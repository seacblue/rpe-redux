/**
 * Browser-side H.264 encoding for the recording path.
 *
 * WebCodecs lets the platform encoder turn each rendered canvas into a compact
 * Annex B access unit. The native host then only muxes those frames with the
 * audio, instead of receiving full PNG frames and encoding them again.
 */
export interface RecordingVideoEncoderOptions {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly bitrateMbps: number;
  /** Use the encoder's target bitrate as an average for content-adaptive VBR. */
  readonly bitrateMode?: "constant" | "variable";
}

/** A configured encoder that writes normalized Annex B frames in order. */
export interface RecordingVideoEncoder {
  /** Encode one rendered canvas at the next timeline index. */
  encode(canvas: HTMLCanvasElement, index: number, signal?: AbortSignal): Promise<void>;
  /** Flush the encoder, wait for all frame writes, and verify frame count. */
  finish(signal?: AbortSignal): Promise<void>;
  /** Release the encoder after a cancel or failure. */
  dispose(): void;
}

/** H.264 Annex A Table A-1 tier limits: [hex, maxFrameMbs, maxMbsPerSec, maxMainKbps, maxHighKbps]. */
type H264LevelRow = readonly [string, number, number, number, number];
const H264_LEVELS: readonly H264LevelRow[] = [
  ["1f", 3_600, 108_000, 14_000, 17_500], // Level 3.1 (up to 720p30)
  ["28", 8_192, 245_760, 20_000, 25_000], // Level 4.0 (up to 1080p30 / 720p60)
  ["2a", 8_704, 522_240, 50_000, 62_500], // Level 4.2 (up to 1080p60)
  ["32", 22_080, 589_824, 135_000, 168_750], // Level 5.0 (up to 1440p30)
  ["33", 36_864, 983_040, 240_000, 300_000], // Level 5.1 (up to 1440p60 / 4K30 / 1080p120)
  ["34", 36_864, 2_073_600, 240_000, 300_000], // Level 5.2 (up to 4K60)
];

const NAL_TYPE_SPS = 7;
const NAL_TYPE_PPS = 8;
const NAL_TYPE_AUD = 9;
const NAL_TYPE_IDR = 5;
const MAX_ENCODE_QUEUE = 8;
const MAX_PENDING_WRITE_CHUNKS = 32;
const BACKPRESSURE_POLL_MS = 10;

/** The encoded chunk writer owned by the native recording session. */
type WriteChunk = (chunk: Uint8Array) => Promise<void>;

/** Parsed `AVCDecoderConfigurationRecord` (`avcC`) parameters. */
export interface ParsedAvcC {
  readonly lengthSize: number;
  readonly sps: readonly Uint8Array[];
  readonly pps: readonly Uint8Array[];
}

/**
 * Derive ordered H.264 RFC 6381 codec strings for the requested geometry,
 * frame rate, and target bitrate.
 *
 * Starts at the lowest compliant H.264 level so common exports (such as 720p30
 * or 1080p60) do not stamp Level 5.2 into SPS/`avcC` and break strict hardware
 * or mobile decoders. High profile candidates precede Main profile fallbacks.
 */
export function candidateRecordingH264Codecs(
  options: Pick<RecordingVideoEncoderOptions, "width" | "height" | "fps" | "bitrateMbps">,
): string[] {
  if (
    !Number.isFinite(options.width) ||
    !Number.isFinite(options.height) ||
    !Number.isFinite(options.fps) ||
    !Number.isFinite(options.bitrateMbps) ||
    options.width < 2 ||
    options.height < 2 ||
    options.fps < 1 ||
    options.bitrateMbps <= 0
  ) {
    return [];
  }
  const frameMbs = Math.ceil(options.width / 16) * Math.ceil(options.height / 16);
  const mbsPerSecond = frameMbs * options.fps;
  const bitrateKbps = options.bitrateMbps * 1000;
  const high: string[] = [];
  const main: string[] = [];
  for (const [hex, maxFrameMbs, maxMbsPerSecond, maxMainKbps, maxHighKbps] of H264_LEVELS) {
    if (frameMbs > maxFrameMbs || mbsPerSecond > maxMbsPerSecond) {
      continue;
    }
    if (bitrateKbps <= maxHighKbps) {
      high.push(`avc1.6400${hex}`);
    }
    if (bitrateKbps <= maxMainKbps) {
      main.push(`avc1.4d00${hex}`);
    }
  }
  return [...high, ...main];
}

/** Convert an arbitrary `AllowSharedBufferSource` into a `Uint8Array` view. */
function toBytes(source: AllowSharedBufferSource): Uint8Array {
  if (source instanceof Uint8Array) {
    return source;
  }
  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  }
  return new Uint8Array(source);
}

/** Validate an H.264 NAL unit header byte (forbidden zero bit clear, type non-zero). */
function isValidNalHeader(nal: Uint8Array): boolean {
  if (nal.byteLength === 0) {
    return false;
  }
  const header = nal[0];
  return (header & 0x80) === 0 && (header & 0x1f) !== 0;
}

/** Return the 5-bit H.264 NAL unit type. */
function nalType(nal: Uint8Array): number {
  return nal[0] & 0x1f;
}

/** True when a NAL unit carries coded video slice data (VCL NAL types 1..5). */
function isVclNal(nal: Uint8Array): boolean {
  const type = nalType(nal);
  return type >= 1 && type <= 5;
}

/** True when any NAL unit in `units` has the requested 5-bit NAL type. */
function hasNalType(units: readonly Uint8Array[], type: number): boolean {
  return units.some((unit) => nalType(unit) === type);
}

/** Byte-for-byte equality for short parameter-set deduplication. */
function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && left.every((byte, index) => byte === right[index]);
}

/**
 * Parse an Annex B byte stream into individual NAL units (without start codes).
 *
 * Returns null when the input is empty, has non-zero leading bytes before the
 * first start code, contains an empty NAL unit, or carries an invalid NAL header.
 */
export function parseAnnexBNalUnits(bytes: Uint8Array): Uint8Array[] | null {
  const length = bytes.byteLength;
  if (length < 4) {
    return null;
  }
  const starts: { offset: number; size: number }[] = [];
  let index = 0;
  while (index + 2 < length) {
    if (
      index + 3 < length &&
      bytes[index] === 0 &&
      bytes[index + 1] === 0 &&
      bytes[index + 2] === 0 &&
      bytes[index + 3] === 1
    ) {
      starts.push({ offset: index, size: 4 });
      index += 4;
      continue;
    }
    if (bytes[index] === 0 && bytes[index + 1] === 0 && bytes[index + 2] === 1) {
      starts.push({ offset: index, size: 3 });
      index += 3;
      continue;
    }
    index += 1;
  }
  if (starts.length === 0) {
    return null;
  }
  // Allow only Annex B zero-byte padding before the first start code.
  for (let leading = 0; leading < starts[0].offset; leading++) {
    if (bytes[leading] !== 0) {
      return null;
    }
  }
  const units: Uint8Array[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i].offset + starts[i].size;
    const end = i + 1 < starts.length ? starts[i + 1].offset : length;
    if (end <= start) {
      return null;
    }
    const unit = bytes.subarray(start, end);
    if (!isValidNalHeader(unit)) {
      return null;
    }
    units.push(unit);
  }
  return units;
}

/** Read `count` length-prefixed NAL units of `expectedType` from an `avcC` record. */
function readAvcCNalList(
  bytes: Uint8Array,
  startOffset: number,
  count: number,
  expectedType: number,
): { units: Uint8Array[]; offset: number } | null {
  let offset = startOffset;
  const units: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    if (offset + 2 > bytes.byteLength) {
      return null;
    }
    const nalLength = (bytes[offset] << 8) | bytes[offset + 1];
    offset += 2;
    if (nalLength === 0 || offset + nalLength > bytes.byteLength) {
      return null;
    }
    const unit = bytes.slice(offset, offset + nalLength);
    if (!isValidNalHeader(unit) || nalType(unit) !== expectedType) {
      return null;
    }
    units.push(unit);
    offset += nalLength;
  }
  return units.length > 0 ? { units, offset } : null;
}

/**
 * Parse an ISO 14496-15 `AVCDecoderConfigurationRecord` (`avcC`) buffer into
 * its NALU length-prefix size and extracted SPS/PPS NAL units.
 */
export function parseAvcC(description: AllowSharedBufferSource): ParsedAvcC | null {
  const bytes = toBytes(description);
  if (bytes.byteLength < 7 || bytes[0] !== 1) {
    return null;
  }
  const lengthSize = (bytes[4] & 0x03) + 1;
  if (lengthSize !== 1 && lengthSize !== 2 && lengthSize !== 4) {
    return null;
  }
  const sps = readAvcCNalList(bytes, 6, bytes[5] & 0x1f, NAL_TYPE_SPS);
  if (!sps || sps.offset >= bytes.byteLength) {
    return null;
  }
  const pps = readAvcCNalList(bytes, sps.offset + 1, bytes[sps.offset], NAL_TYPE_PPS);
  return pps ? { lengthSize, sps: sps.units, pps: pps.units } : null;
}

/**
 * Parse a length-prefixed AVCC sample into individual NAL units.
 *
 * Returns null unless the length chain consumes the entire buffer exactly and
 * every NAL unit carries a valid header.
 */
export function parseAvccNalUnits(bytes: Uint8Array, lengthSize = 4): Uint8Array[] | null {
  if (
    bytes.byteLength <= lengthSize ||
    (lengthSize !== 1 && lengthSize !== 2 && lengthSize !== 4)
  ) {
    return null;
  }
  const units: Uint8Array[] = [];
  let offset = 0;
  while (offset < bytes.byteLength) {
    if (offset + lengthSize > bytes.byteLength) {
      return null;
    }
    let nalLength = 0;
    for (let byteIndex = 0; byteIndex < lengthSize; byteIndex++) {
      nalLength = nalLength * 256 + bytes[offset + byteIndex];
    }
    offset += lengthSize;
    if (nalLength === 0 || offset + nalLength > bytes.byteLength) {
      return null;
    }
    const unit = bytes.subarray(offset, offset + nalLength);
    if (!isValidNalHeader(unit)) {
      return null;
    }
    units.push(unit);
    offset += nalLength;
  }
  return units.length > 0 ? units : null;
}

/** Serialize NAL units into a canonical 4-byte start-code Annex B byte stream. */
export function encodeAnnexBNalUnits(units: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const unit of units) {
    total += 4 + unit.byteLength;
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const unit of units) {
    output[offset] = 0;
    output[offset + 1] = 0;
    output[offset + 2] = 0;
    output[offset + 3] = 1;
    output.set(unit, offset + 4);
    offset += 4 + unit.byteLength;
  }
  return output;
}

/** True when `bytes` begins with a 4-byte Annex B start code (`00 00 00 01`). */
function startsWithFourByteStartCode(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 1
  );
}

/** Merge buffered non-VCL units with incoming units, keeping one AUD and current parameter sets. */
function mergeAccessUnitNals(
  previous: readonly Uint8Array[],
  incoming: readonly Uint8Array[],
): Uint8Array[] {
  const replaceAud = hasNalType(incoming, NAL_TYPE_AUD);
  const replaceSps = hasNalType(incoming, NAL_TYPE_SPS);
  const replacePps = hasNalType(incoming, NAL_TYPE_PPS);
  const combined = previous.filter((unit) => {
    const type = nalType(unit);
    return !(
      (type === NAL_TYPE_AUD && replaceAud) ||
      (type === NAL_TYPE_SPS && replaceSps) ||
      (type === NAL_TYPE_PPS && replacePps)
    );
  });
  combined.push(...incoming);
  let lastAud: Uint8Array | null = null;
  const body: Uint8Array[] = [];
  for (const unit of combined) {
    const type = nalType(unit);
    if (type === NAL_TYPE_AUD) {
      lastAud = unit;
    } else if (
      (type !== NAL_TYPE_SPS && type !== NAL_TYPE_PPS) ||
      !body.some((existing) => bytesEqual(existing, unit))
    ) {
      body.push(unit);
    }
  }
  return lastAud ? [lastAud, ...body] : body;
}

/**
 * Stateful normalizer turning WebCodecs H.264 chunks into one canonical Annex B
 * access unit per video frame (converting AVCC/`avcC`, ordering/injecting
 * SPS/PPS on keyframes, coalescing standalone non-VCL chunks, and enforcing
 * monotonic timestamps).
 */
export class H264AccessUnitNormalizer {
  private avccLengthSize = 4;
  private sawAvccDescription = false;
  private sawUnambiguousAnnexB = false;
  private cachedSps: Uint8Array[] = [];
  private cachedPps: Uint8Array[] = [];
  private pendingPrefixNals: Uint8Array[] = [];
  private lastTimestamp: number | null = null;
  private emittedFrames = 0;

  /** Number of complete VCL video frames emitted so far. */
  get frameCount(): number {
    return this.emittedFrames;
  }

  /** True when a standalone non-VCL prefix chunk has not yet been attached to a VCL frame. */
  get hasPendingPrefix(): boolean {
    return this.pendingPrefixNals.length > 0;
  }

  /** Normalize one WebCodecs chunk; returns null for buffered non-VCL prefix chunks. */
  push(
    bytes: Uint8Array,
    chunkType: EncodedVideoChunkType,
    timestamp: number,
    metadata?: EncodedVideoChunkMetadata,
  ): Uint8Array | null {
    if (bytes.byteLength === 0) {
      throw new Error("recording_invalid_frame:empty_chunk");
    }
    const parsedAvcC = metadata?.decoderConfig?.description
      ? parseAvcC(metadata.decoderConfig.description)
      : null;
    if (parsedAvcC) {
      this.sawAvccDescription = true;
      this.avccLengthSize = parsedAvcC.lengthSize;
      this.cachedSps = parsedAvcC.sps.map((unit) => unit.slice());
      this.cachedPps = parsedAvcC.pps.map((unit) => unit.slice());
      this.pendingPrefixNals = this.pendingPrefixNals.filter((unit) => {
        const type = nalType(unit);
        return type !== NAL_TYPE_SPS && type !== NAL_TYPE_PPS;
      });
    }
    const units = this.extractNalUnits(bytes, chunkType);
    if (!units) {
      throw new Error("recording_invalid_frame:malformed_h264");
    }
    const chunkSps = units.filter((unit) => nalType(unit) === NAL_TYPE_SPS);
    const chunkPps = units.filter((unit) => nalType(unit) === NAL_TYPE_PPS);
    if (chunkSps.length > 0) {
      this.cachedSps = chunkSps.map((unit) => unit.slice());
    }
    if (chunkPps.length > 0) {
      this.cachedPps = chunkPps.map((unit) => unit.slice());
    }
    if (!units.some(isVclNal)) {
      this.pendingPrefixNals = mergeAccessUnitNals(
        this.pendingPrefixNals,
        units.map((unit) => unit.slice()),
      );
      return null;
    }
    if (this.lastTimestamp !== null && timestamp < this.lastTimestamp) {
      throw new Error("recording_encoder_failed:out_of_order_frame");
    }
    this.lastTimestamp = timestamp;
    const merged = mergeAccessUnitNals(this.pendingPrefixNals, units);
    this.pendingPrefixNals = [];
    const needsParameterSets =
      this.emittedFrames === 0 || chunkType === "key" || hasNalType(merged, NAL_TYPE_IDR);
    const hasInlineParamSets = hasNalType(merged, NAL_TYPE_SPS) || hasNalType(merged, NAL_TYPE_PPS);

    let ordered = merged;
    if (needsParameterSets || hasInlineParamSets) {
      const auds = merged.filter((unit) => nalType(unit) === NAL_TYPE_AUD);
      const spsList = merged.filter((unit) => nalType(unit) === NAL_TYPE_SPS);
      const ppsList = merged.filter((unit) => nalType(unit) === NAL_TYPE_PPS);
      const rest = merged.filter((unit) => {
        const type = nalType(unit);
        return type !== NAL_TYPE_AUD && type !== NAL_TYPE_SPS && type !== NAL_TYPE_PPS;
      });
      const finalSps = needsParameterSets && spsList.length === 0 ? this.cachedSps : spsList;
      const finalPps = needsParameterSets && ppsList.length === 0 ? this.cachedPps : ppsList;
      if (needsParameterSets && (finalSps.length === 0 || finalPps.length === 0)) {
        throw new Error("recording_invalid_frame:missing_parameter_sets");
      }
      ordered = [...auds, ...finalSps, ...finalPps, ...rest];
    }

    this.emittedFrames += 1;
    return encodeAnnexBNalUnits(ordered);
  }

  /** Extract NAL units, resolving AVCC vs 3/4-byte Annex B even on 256..511-byte NAL lengths. */
  private extractNalUnits(
    bytes: Uint8Array,
    chunkType: EncodedVideoChunkType,
  ): Uint8Array[] | null {
    const avcc = parseAvccNalUnits(bytes, this.avccLengthSize);
    const annexb = parseAnnexBNalUnits(bytes);
    if (annexb && !avcc) {
      this.sawUnambiguousAnnexB = true;
      return annexb;
    }
    if (avcc && !annexb) {
      return avcc;
    }
    if (!avcc || !annexb) {
      return null;
    }
    if (startsWithFourByteStartCode(bytes)) {
      return annexb;
    }
    // Disambiguate rare 3-byte start-code vs 256..511-byte AVCC length collisions
    // using the WebCodecs chunk type before falling back to stream format hints.
    const predicates =
      chunkType === "key"
        ? [(u: readonly Uint8Array[]) => hasNalType(u, NAL_TYPE_IDR)]
        : [
            (u: readonly Uint8Array[]) => u.some(isVclNal),
            (u: readonly Uint8Array[]) => hasNalType(u, 1),
          ];
    for (const matches of predicates) {
      const avccHit = matches(avcc);
      if (avccHit !== matches(annexb)) {
        return avccHit ? avcc : annexb;
      }
    }
    return this.sawAvccDescription && !this.sawUnambiguousAnnexB ? avcc : annexb;
  }
}

/**
 * Pick a supported Annex B H.264 configuration, or null when the platform
 * encoder cannot take this geometry or refuses Annex B output. Unsupported
 * configurations fall back to the PNG path rather than failing the export.
 */
export async function selectRecordingVideoConfig(
  options: RecordingVideoEncoderOptions,
): Promise<VideoEncoderConfig | null> {
  if (
    typeof VideoEncoder === "undefined" ||
    !Number.isFinite(options.bitrateMbps) ||
    options.bitrateMbps <= 0
  ) {
    return null;
  }
  const bitrateMode = options.bitrateMode ?? "variable";
  const bitrate = Math.round(options.bitrateMbps * 1_000_000);
  const codecs = candidateRecordingH264Codecs(options);
  for (const codec of codecs) {
    const config: VideoEncoderConfig = {
      codec,
      width: options.width,
      height: options.height,
      bitrate,
      bitrateMode,
      framerate: options.fps,
      hardwareAcceleration: "prefer-hardware",
      // The native host muxes the raw Annex B stream with `-c:v copy`, which
      // assigns timestamps in write order. A quality profile may enable
      // B-frames and emit chunks in decode order; realtime keeps output in
      // presentation order so the copied stream plays back correctly.
      latencyMode: "realtime",
      avc: { format: "annexb" },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (!support.supported) {
        continue;
      }
      const resolved = support.config ?? config;
      if (resolved.avc?.format === "annexb") {
        return { ...resolved, avc: { format: "annexb" } };
      }
    } catch {
      // A rejected codec is simply not the one this platform offers.
    }
  }
  return null;
}

/** Close a `VideoEncoder` if still open, ignoring errors from an already-failed instance. */
function closeEncoderSafely(encoder: VideoEncoder): void {
  try {
    if (encoder.state !== "closed") {
      encoder.close();
    }
  } catch {
    // Closing an encoder that already failed is allowed to be a no-op.
  }
}

/** Throw an `AbortError` when the caller cancelled the recording. */
function checkSignal(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Cancelled", "AbortError");
  }
}

/** Create the encoder and its bounded, ordered Annex B chunk-writing loop. */
export function createRecordingVideoEncoder(
  config: VideoEncoderConfig,
  fps: number,
  writeChunk: WriteChunk,
): RecordingVideoEncoder {
  const keyframeInterval = Math.max(1, Math.round(fps));
  const normalizer = new H264AccessUnitNormalizer();
  const queue: Uint8Array[] = [];
  let queueHead = 0;
  let submittedFrames = 0;
  let failure: unknown = null;
  let writeFailure: unknown = null;
  let closed = false;
  let disposed = false;
  let wakeWriter: (() => void) | null = null;
  let wakeProducer: (() => void) | null = null;

  const pendingWriteCount = () => queue.length - queueHead;
  const notify = (which: "writer" | "producer") => {
    const resolve = which === "writer" ? wakeWriter : wakeProducer;
    if (which === "writer") {
      wakeWriter = null;
    } else {
      wakeProducer = null;
    }
    resolve?.();
  };
  const notifyWriter = () => notify("writer");
  const notifyProducer = () => notify("producer");
  const dequeueChunk = (): Uint8Array | undefined => {
    if (queueHead >= queue.length) {
      return undefined;
    }
    const chunk = queue[queueHead++];
    if (queueHead >= 32 && queueHead * 2 >= queue.length) {
      queue.splice(0, queueHead);
      queueHead = 0;
    }
    return chunk;
  };

  const encoder = new VideoEncoder({
    output(chunk, metadata) {
      if (disposed || failure || writeFailure) {
        return;
      }
      try {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        const normalized = normalizer.push(bytes, chunk.type, chunk.timestamp, metadata);
        if (!disposed && normalized) {
          queue.push(normalized);
          notifyWriter();
        }
      } catch (error) {
        if (!disposed) {
          failure = error;
          notifyWriter();
        }
      } finally {
        notifyProducer();
      }
    },
    error(error) {
      if (disposed) {
        return;
      }
      failure = error;
      notifyWriter();
      notifyProducer();
    },
  });
  try {
    encoder.configure({ ...config, avc: { format: "annexb" } });
  } catch (error) {
    disposed = true;
    closed = true;
    closeEncoderSafely(encoder);
    throw error;
  }

  const dispose = () => {
    disposed = true;
    closed = true;
    queue.length = 0;
    queueHead = 0;
    notifyWriter();
    notifyProducer();
    closeEncoderSafely(encoder);
  };

  // The native stream must receive chunks in production order. Encoding stays
  // ahead of this loop up to a bounded queue of compressed access units.
  const drained = (async () => {
    while (!disposed) {
      if (failure) {
        throw failure;
      }
      const chunk = dequeueChunk();
      if (chunk) {
        await writeChunk(chunk);
        if (disposed) {
          return;
        }
        notifyProducer();
        continue;
      }
      if (closed) {
        return;
      }
      await new Promise<void>((resolve) => {
        wakeWriter = resolve;
      });
    }
  })().catch((error: unknown) => {
    if (!disposed) {
      writeFailure = error;
    }
    notifyProducer();
  });

  const check = () => {
    if (failure) {
      throw failure;
    }
    if (writeFailure) {
      throw writeFailure;
    }
    if (disposed) {
      throw new DOMException("Cancelled", "AbortError");
    }
  };

  const waitForBackpressure = (signal?: AbortSignal): Promise<void> =>
    new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        if (wakeProducer === done) {
          wakeProducer = null;
        }
        resolve();
      };
      wakeProducer = done;
      signal?.addEventListener("abort", done, { once: true });
      const timer = setTimeout(done, BACKPRESSURE_POLL_MS);
    });

  const drainBackpressure = async (signal?: AbortSignal): Promise<void> => {
    while (
      encoder.encodeQueueSize > MAX_ENCODE_QUEUE ||
      pendingWriteCount() >= MAX_PENDING_WRITE_CHUNKS
    ) {
      await waitForBackpressure(signal);
      checkSignal(signal);
      check();
    }
  };

  return {
    async encode(canvas, index, signal) {
      checkSignal(signal);
      check();
      await drainBackpressure(signal);
      const timestamp = Math.round((index * 1_000_000) / fps);
      const nextTimestamp = Math.round(((index + 1) * 1_000_000) / fps);
      const frame = new VideoFrame(canvas, {
        timestamp,
        duration: Math.max(1, nextTimestamp - timestamp),
      });
      try {
        encoder.encode(frame, { keyFrame: index % keyframeInterval === 0 });
        submittedFrames += 1;
      } finally {
        frame.close();
      }
      await drainBackpressure(signal);
    },
    async finish(signal) {
      checkSignal(signal);
      check();
      let flushError: unknown = null;
      let onAbort: (() => void) | null = null;
      const abortPromise = signal
        ? new Promise<never>((_, reject) => {
            onAbort = () => {
              dispose();
              reject(new DOMException("Cancelled", "AbortError"));
            };
            if (signal.aborted) {
              onAbort();
              return;
            }
            signal.addEventListener("abort", onAbort, { once: true });
          })
        : null;
      void abortPromise?.catch(() => {});
      const race = (task: Promise<void>) =>
        abortPromise ? Promise.race([task, abortPromise]) : task;
      try {
        let flushPromise: Promise<void> = Promise.resolve();
        try {
          flushPromise = encoder.flush().catch((error: unknown) => {
            flushError = error;
          });
        } catch (error) {
          flushError = error;
        }
        try {
          await race(flushPromise);
        } finally {
          closed = true;
          notifyWriter();
          notifyProducer();
        }
        await race(drained);
      } finally {
        closed = true;
        notifyWriter();
        notifyProducer();
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
        closeEncoderSafely(encoder);
      }
      checkSignal(signal);
      if (flushError) {
        throw flushError;
      }
      check();
      if (normalizer.frameCount !== submittedFrames) {
        throw new Error(
          `recording_incomplete_frames:expected_${submittedFrames}_got_${normalizer.frameCount}`,
        );
      }
    },
    dispose,
  };
}

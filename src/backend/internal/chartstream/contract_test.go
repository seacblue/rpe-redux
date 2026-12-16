// Cross-language chart-stream contract tests. The shared JSON fixture under
// src/test/fixtures pins frame bytes, frame kinds, shared line flags, and the
// index and line-summary fields that the Go service and TypeScript worker expose.

package chartstream

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"testing"
)

type chartStreamContract struct {
	FrameKinds         map[string]int `json:"frameKinds"`
	LineFlags          map[string]int `json:"lineFlags"`
	SharedLineFlagMask int            `json:"sharedLineFlagMask"`
	IndexVersion       int            `json:"indexVersion"`
	Frames             []frameVector  `json:"frames"`
	Indexes            []indexVector  `json:"indexes"`
}

type frameVector struct {
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Encoding string `json:"encoding"`
	Payload  string `json:"payload"`
	Index    uint32 `json:"index"`
	Start    uint32 `json:"start"`
	Count    uint32 `json:"count"`
	Code     string `json:"code"`
	Message  string `json:"message"`
	Path     string `json:"path"`
	FrameHex string `json:"frameHex"`
}

type indexVector struct {
	Name     string `json:"name"`
	Chart    string `json:"chart"`
	Expected struct {
		HeaderDigest string         `json:"headerDigest"`
		AssetNames   []string       `json:"assetNames"`
		Canonical    bool           `json:"canonical"`
		TotalBytes   map[string]int `json:"totalBytes"`
		Lines        []expectedLine `json:"lines"`
	} `json:"expected"`
}

type expectedLine struct {
	Index           int               `json:"index"`
	NoteCount       int               `json:"noteCount"`
	EventCount      int               `json:"eventCount"`
	SpeedEventCount int               `json:"speedEventCount"`
	StartSeconds    *float64          `json:"startSeconds"`
	EndSeconds      *float64          `json:"endSeconds"`
	Intervals       [][2]float64      `json:"intervals"`
	Digest          string            `json:"digest"`
	Flags           int               `json:"flags"`
	Group           float64           `json:"group"`
	Father          float64           `json:"father"`
	ID              *string           `json:"id"`
	SourceRange     map[string][2]int `json:"sourceRange"`
}

func loadChartStreamContract(t *testing.T) chartStreamContract {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("cannot locate the contract test source file")
	}
	path := filepath.Join(
		filepath.Dir(file), "..", "..", "..", "..",
		"src", "test", "fixtures", "chartStreamContract.json",
	)
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read shared chart stream fixture: %v", err)
	}
	var fixture chartStreamContract
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatalf("decode shared chart stream fixture: %v", err)
	}
	return fixture
}

func mustHex(t *testing.T, value string) []byte {
	t.Helper()
	decoded, err := hex.DecodeString(value)
	if err != nil {
		t.Fatalf("decode frame hex: %v", err)
	}
	return decoded
}

func TestChartStreamContractKindsAndFlags(t *testing.T) {
	fixture := loadChartStreamContract(t)
	goKinds := map[string]FrameKind{
		"header": KindHeader, "index": KindIndex, "line": KindLine, "lines": KindLines,
		"effects": KindEffects, "block": KindBlock, "end": KindEnd, "error": KindError,
	}
	if len(fixture.FrameKinds) != len(goKinds) {
		t.Fatalf("fixture frame kinds = %v, want %d entries", fixture.FrameKinds, len(goKinds))
	}
	for name, want := range goKinds {
		if got := fixture.FrameKinds[name]; got != int(want) {
			t.Fatalf("frame kind %s = %d, Go constant = %d", name, got, want)
		}
	}
	goFlags := map[string]int{
		"invalid": LineFlagInvalid, "unbounded": LineFlagUnbounded, "static": LineFlagStatic,
		"shader": LineFlagShader, "noise": LineFlagNoise,
	}
	if len(fixture.LineFlags) != len(goFlags) {
		t.Fatalf("fixture line flags = %v, want %d entries", fixture.LineFlags, len(goFlags))
	}
	mask := 0
	for name, want := range goFlags {
		got := fixture.LineFlags[name]
		if got != want {
			t.Fatalf("line flag %s = %d, Go constant = %d", name, got, want)
		}
		mask |= got
	}
	if fixture.SharedLineFlagMask != mask {
		t.Fatalf("shared line flag mask = %d, want %d", fixture.SharedLineFlagMask, mask)
	}
}

func TestChartStreamContractFrames(t *testing.T) {
	fixture := loadChartStreamContract(t)
	for _, vector := range fixture.Frames {
		t.Run(vector.Name, func(t *testing.T) {
			kindValue, ok := fixture.FrameKinds[vector.Kind]
			if !ok {
				t.Fatalf("unknown fixture frame kind %q", vector.Kind)
			}
			kind := FrameKind(kindValue)
			payload := []byte(vector.Payload)
			var frame []byte
			switch vector.Encoding {
			case "raw":
				frame = EncodeFrame(kind, payload)
			case "line":
				frame = EncodeLineFrame(vector.Index, payload)
				var streamed bytes.Buffer
				if err := WriteLineFrame(&streamed, vector.Index, payload); err != nil {
					t.Fatal(err)
				}
				if !bytes.Equal(streamed.Bytes(), frame) {
					t.Fatal("WriteLineFrame differs from EncodeLineFrame")
				}
			case "lines":
				frame = EncodeLinesFrame(vector.Start, vector.Count, payload)
				var streamed bytes.Buffer
				if err := WriteLinesFrame(&streamed, vector.Start, vector.Count, payload); err != nil {
					t.Fatal(err)
				}
				if !bytes.Equal(streamed.Bytes(), frame) {
					t.Fatal("WriteLinesFrame differs from EncodeLinesFrame")
				}
			case "json":
				var value any
				if err := json.Unmarshal(payload, &value); err != nil {
					t.Fatalf("decode JSON payload: %v", err)
				}
				encoded, err := EncodeJSONFrame(kind, value)
				if err != nil {
					t.Fatal(err)
				}
				frame = encoded
				var streamed bytes.Buffer
				if err := WriteJSONFrame(&streamed, kind, value); err != nil {
					t.Fatal(err)
				}
				if !bytes.Equal(streamed.Bytes(), frame) {
					t.Fatal("WriteJSONFrame differs from EncodeJSONFrame")
				}
			case "error":
				value := struct {
					Code    string `json:"code"`
					Message string `json:"message"`
					Path    string `json:"path"`
				}{Code: vector.Code, Message: vector.Message, Path: vector.Path}
				encoded, err := EncodeJSONFrame(kind, value)
				if err != nil {
					t.Fatal(err)
				}
				frame = encoded
			default:
				t.Fatalf("unknown fixture frame encoding %q", vector.Encoding)
			}

			want := mustHex(t, vector.FrameHex)
			if !bytes.Equal(frame, want) {
				t.Fatalf("frame bytes = %x, want %s", frame, vector.FrameHex)
			}
			if length := binary.LittleEndian.Uint32(want[0:4]); int(length) != len(want)-5 {
				t.Fatalf("length prefix = %d, frame payload bytes = %d", length, len(want)-5)
			}
			if want[4] != byte(kind) {
				t.Fatalf("kind byte = %d, want %d", want[4], kind)
			}
			expectedPayload := payload
			if vector.Encoding == "line" {
				expectedPayload = make([]byte, 4+len(payload))
				binary.LittleEndian.PutUint32(expectedPayload[0:4], vector.Index)
				copy(expectedPayload[4:], payload)
			} else if vector.Encoding == "lines" {
				expectedPayload = make([]byte, 8+len(payload))
				binary.LittleEndian.PutUint32(expectedPayload[0:4], vector.Start)
				binary.LittleEndian.PutUint32(expectedPayload[4:8], vector.Count)
				copy(expectedPayload[8:], payload)
			}

			frames, err := DecodeFrames(frame)
			if err != nil {
				t.Fatalf("decode frame: %v", err)
			}
			if len(frames) != 1 || frames[0].Kind != kind || !bytes.Equal(frames[0].Payload, expectedPayload) {
				t.Fatalf("decoded frame = %#v, want kind %d and payload %q", frames, kind, vector.Payload)
			}
			switch vector.Encoding {
			case "line":
				index, raw, err := DecodeLinePayload(frames[0])
				if err != nil || index != vector.Index || !bytes.Equal(raw, payload) {
					t.Fatalf("line payload = %d %q %v, want %d %q", index, raw, err, vector.Index, vector.Payload)
				}
			case "lines":
				start, count, raw, err := DecodeLinesPayload(frames[0])
				if err != nil || start != vector.Start || count != vector.Count || !bytes.Equal(raw, payload) {
					t.Fatalf(
						"lines payload = %d/%d %q %v, want %d/%d %q",
						start, count, raw, err, vector.Start, vector.Count, vector.Payload,
					)
				}
			case "json", "error":
				var decoded any
				if err := DecodeJSONFrame(frames[0], &decoded); err != nil {
					t.Fatal(err)
				}
				var wantValue any
				if err := json.Unmarshal(payload, &wantValue); err != nil {
					t.Fatal(err)
				}
				if !reflect.DeepEqual(decoded, wantValue) {
					t.Fatalf("decoded JSON = %#v, want %#v", decoded, wantValue)
				}
			}
		})
	}
}

func TestChartStreamContractFramesAsOneStream(t *testing.T) {
	fixture := loadChartStreamContract(t)
	var stream []byte
	want := make([]Frame, 0, len(fixture.Frames))
	for _, vector := range fixture.Frames {
		kind := FrameKind(fixture.FrameKinds[vector.Kind])
		stream = append(stream, mustHex(t, vector.FrameHex)...)
		payload := []byte(vector.Payload)
		if vector.Encoding == "line" {
			prefixed := make([]byte, 4+len(payload))
			binary.LittleEndian.PutUint32(prefixed[0:4], vector.Index)
			copy(prefixed[4:], payload)
			payload = prefixed
		} else if vector.Encoding == "lines" {
			prefixed := make([]byte, 8+len(payload))
			binary.LittleEndian.PutUint32(prefixed[0:4], vector.Start)
			binary.LittleEndian.PutUint32(prefixed[4:8], vector.Count)
			copy(prefixed[8:], payload)
			payload = prefixed
		}
		want = append(want, Frame{Kind: kind, Payload: payload})
	}

	decoded, err := DecodeFrames(stream)
	if err != nil {
		t.Fatalf("decode stream: %v", err)
	}
	if len(decoded) != len(want) {
		t.Fatalf("decoded frames = %d, want %d", len(decoded), len(want))
	}
	for index := range want {
		if decoded[index].Kind != want[index].Kind ||
			!bytes.Equal(decoded[index].Payload, want[index].Payload) {
			t.Fatalf("frame %d = %#v, want kind %d payload %q", index, decoded[index], want[index].Kind, want[index].Payload)
		}
	}

	incremental := &Decoder{}
	split := make([]Frame, 0, len(want))
	for _, value := range stream {
		part, err := incremental.Push([]byte{value})
		if err != nil {
			t.Fatalf("push byte: %v", err)
		}
		split = append(split, part...)
	}
	if incremental.Pending() != 0 {
		t.Fatalf("pending bytes = %d, want 0", incremental.Pending())
	}
	if !reflect.DeepEqual(split, decoded) {
		t.Fatalf("byte-split decode = %#v, want %#v", split, decoded)
	}
}

func TestChartStreamContractIndexes(t *testing.T) {
	fixture := loadChartStreamContract(t)
	for _, indexCase := range fixture.Indexes {
		t.Run(indexCase.Name, func(t *testing.T) {
			source := []byte(indexCase.Chart)
			artifact, err := Build(source)
			if err != nil {
				t.Fatalf("build index: %v", err)
			}
			index := artifact.Index
			expected := indexCase.Expected
			if index.Version != fixture.IndexVersion {
				t.Fatalf("index version = %d, want %d", index.Version, fixture.IndexVersion)
			}
			if index.HeaderDigest != expected.HeaderDigest {
				t.Fatalf("header digest = %s, want %s", index.HeaderDigest, expected.HeaderDigest)
			}
			if !reflect.DeepEqual(index.AssetNames, expected.AssetNames) {
				t.Fatalf("asset names = %#v, want %#v", index.AssetNames, expected.AssetNames)
			}
			if index.Canonical != expected.Canonical {
				t.Fatalf("canonical = %v, want %v", index.Canonical, expected.Canonical)
			}
			if index.TotalBytes != expected.TotalBytes["utf8"] {
				t.Fatalf("total bytes = %d, want UTF-8 bytes %d", index.TotalBytes, expected.TotalBytes["utf8"])
			}
			if len(index.Lines) != len(expected.Lines) {
				t.Fatalf("lines = %d, want %d", len(index.Lines), len(expected.Lines))
			}
			for lineIndex, want := range expected.Lines {
				got := index.Lines[lineIndex]
				label := "line summary"
				if got.Index != want.Index || got.NoteCount != want.NoteCount ||
					got.EventCount != want.EventCount || got.SpeedEventCount != want.SpeedEventCount {
					t.Fatalf("%s counts = %#v, want %#v", label, got, want)
				}
				if !optionalFloatEqual(got.StartSeconds, want.StartSeconds) ||
					!optionalFloatEqual(got.EndSeconds, want.EndSeconds) {
					t.Fatalf("%s bounds = %v/%v, want %v/%v", label, got.StartSeconds, got.EndSeconds, want.StartSeconds, want.EndSeconds)
				}
				gotIntervals := got.Intervals
				if gotIntervals == nil {
					gotIntervals = [][2]float64{}
				}
				wantIntervals := want.Intervals
				if wantIntervals == nil {
					wantIntervals = [][2]float64{}
				}
				if !reflect.DeepEqual(gotIntervals, wantIntervals) {
					t.Fatalf("%s intervals = %#v, want %#v", label, gotIntervals, wantIntervals)
				}
				if got.Digest != want.Digest {
					t.Fatalf("%s digest = %s, want %s", label, got.Digest, want.Digest)
				}
				if got.Flags&fixture.SharedLineFlagMask != want.Flags {
					t.Fatalf("%s shared flags = %d, want %d", label, got.Flags&fixture.SharedLineFlagMask, want.Flags)
				}
				if got.Group != want.Group || got.Father != want.Father {
					t.Fatalf("%s group/father = %v/%v, want %v/%v", label, got.Group, got.Father, want.Group, want.Father)
				}
				wantID := ""
				if want.ID != nil {
					wantID = *want.ID
				}
				if got.ID != wantID {
					t.Fatalf("%s id = %q, want %q", label, got.ID, wantID)
				}
				rangeBytes := want.SourceRange["utf8"]
				if got.ByteOffset != rangeBytes[0] || got.ByteLength != rangeBytes[1] {
					t.Fatalf("%s source range = %d/%d, want UTF-8 %d/%d", label, got.ByteOffset, got.ByteLength, rangeBytes[0], rangeBytes[1])
				}
				end := got.ByteOffset + got.ByteLength
				if got.ByteOffset < 0 || end > len(source) || !json.Valid(source[got.ByteOffset:end]) {
					t.Fatalf("%s byte range %d/%d does not slice one JSON value", label, got.ByteOffset, got.ByteLength)
				}
			}
		})
	}
}

func optionalFloatEqual(left, right *float64) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	return *left == *right
}

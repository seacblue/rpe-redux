// Tests for bounded WebSocket writes used by streamed collaboration assets.

package ws

import (
	"bufio"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// blockingWriteConn keeps the writer goroutine on its first frame until the
// test explicitly releases it, making the bounded outgoing queue deterministic.
type blockingWriteConn struct {
	started     chan struct{}
	release     chan struct{}
	startOnce   sync.Once
	releaseOnce sync.Once
}

func (c *blockingWriteConn) Read([]byte) (int, error) { return 0, io.EOF }

func (c *blockingWriteConn) Write(payload []byte) (int, error) {
	c.startOnce.Do(func() { close(c.started) })
	<-c.release
	return len(payload), nil
}

func (c *blockingWriteConn) Close() error {
	c.releaseOnce.Do(func() { close(c.release) })
	return nil
}

func (c *blockingWriteConn) LocalAddr() net.Addr              { return netAddr{} }
func (c *blockingWriteConn) RemoteAddr() net.Addr             { return netAddr{} }
func (c *blockingWriteConn) SetDeadline(time.Time) error      { return nil }
func (c *blockingWriteConn) SetReadDeadline(time.Time) error  { return nil }
func (c *blockingWriteConn) SetWriteDeadline(time.Time) error { return nil }

// netAddr is the minimal net.Addr implementation required by net.Conn.
type netAddr struct{}

func (netAddr) Network() string { return "test" }
func (netAddr) String() string  { return "test" }

// TestLargeTextMessageAcceptsRoomChartPayloads guards the room-create path:
// authored charts can exceed the 4 MiB asset-chunk budget. A masked frame just
// over 5 MiB must arrive intact instead of closing the socket.
func TestLargeTextMessageAcceptsRoomChartPayloads(t *testing.T) {
	serverConn, clientConn := net.Pipe()
	defer clientConn.Close()
	socket := newConn(serverConn, bufio.NewReader(serverConn))
	defer socket.Close()

	const payloadSize = 5 << 20
	frame := make([]byte, 14+payloadSize)
	frame[0] = 0x81
	frame[1] = 0x80 | 127
	binary.BigEndian.PutUint64(frame[2:10], payloadSize)
	// Mask bytes stay zero, so the payload passes through unchanged.
	go func() {
		_, _ = clientConn.Write(frame)
	}()

	payload, err := socket.ReadMessage()
	if err != nil {
		t.Fatalf("read large message: %v", err)
	}
	if len(payload) != payloadSize {
		t.Fatalf("payload length = %d, want %d", len(payload), payloadSize)
	}
}

func TestWriteTextWaitBackpressuresInsteadOfDropping(t *testing.T) {
	raw := &blockingWriteConn{
		started: make(chan struct{}),
		release: make(chan struct{}),
	}
	socket := newConn(raw, bufio.NewReader(nil))
	defer socket.Close()

	if err := socket.WriteText([]byte("first")); err != nil {
		t.Fatal(err)
	}
	select {
	case <-raw.started:
	case <-time.After(time.Second):
		t.Fatal("writer did not start")
	}
	for index := 0; index < queueSize; index++ {
		if err := socket.WriteText([]byte("queued")); err != nil {
			t.Fatalf("queue write %d: %v", index, err)
		}
	}

	completed := make(chan error, 1)
	go func() { completed <- socket.WriteTextWait([]byte("backpressured")) }()
	select {
	case err := <-completed:
		t.Fatalf("backpressured write returned before capacity: %v", err)
	case <-time.After(20 * time.Millisecond):
	}

	raw.releaseOnce.Do(func() { close(raw.release) })
	select {
	case err := <-completed:
		if err != nil {
			t.Fatalf("backpressured write failed after capacity returned: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("backpressured write did not complete")
	}
}

func writeMaskedClientFrame(w io.Writer, opcode byte, payload []byte) error {
	header := []byte{0x80 | opcode, 0x80 | byte(len(payload)), 0, 0, 0, 0}
	if _, err := w.Write(header); err != nil {
		return err
	}
	_, err := w.Write(payload)
	return err
}

func readServerFrame(r *bufio.Reader) (byte, []byte, error) {
	header := make([]byte, 2)
	if _, err := io.ReadFull(r, header); err != nil {
		return 0, nil, err
	}
	opcode := header[0] & 0x0f
	length := int(header[1] & 0x7f)
	payload := make([]byte, length)
	if _, err := io.ReadFull(r, payload); err != nil {
		return 0, nil, err
	}
	return opcode, payload, nil
}

func TestUpgradeNegotiatesBridgeSubprotocolWithoutEchoingAuthToken(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		socket, err := Upgrade(w, r)
		if err != nil {
			return
		}
		defer socket.Close()
		_, _ = socket.ReadMessage()
	}))
	defer server.Close()

	dial := func(protocolHeader string) string {
		t.Helper()
		addr := strings.TrimPrefix(server.URL, "http://")
		conn, err := net.DialTimeout("tcp", addr, time.Second)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		_ = conn.SetDeadline(time.Now().Add(2 * time.Second))
		extra := ""
		if protocolHeader != "" {
			extra = "Sec-WebSocket-Protocol: " + protocolHeader + "\r\n"
		}
		req := fmt.Sprintf(
			"GET / HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"+
				"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n%s\r\n",
			addr,
			extra,
		)
		if _, err := io.WriteString(conn, req); err != nil {
			t.Fatal(err)
		}
		reader := bufio.NewReader(conn)
		var lines []string
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				t.Fatal(err)
			}
			lines = append(lines, line)
			if line == "\r\n" {
				break
			}
		}
		return strings.Join(lines, "")
	}

	withBridge := dial("redux-bridge.v1, redux-auth.super-secret-token")
	if !strings.Contains(withBridge, "101 Switching Protocols") {
		t.Fatalf("expected 101 response, got %q", withBridge)
	}
	if !strings.Contains(withBridge, "Sec-WebSocket-Protocol: redux-bridge.v1\r\n") {
		t.Fatalf("missing negotiated bridge subprotocol: %q", withBridge)
	}
	if strings.Contains(withBridge, "redux-auth") || strings.Contains(withBridge, "super-secret-token") {
		t.Fatalf("handshake echoed auth token: %q", withBridge)
	}

	withoutBridge := dial("other-proto")
	if strings.Contains(withoutBridge, "Sec-WebSocket-Protocol:") {
		t.Fatalf("unexpected subprotocol header: %q", withoutBridge)
	}
}

func TestWritePingAndPongRefreshesReadTimeout(t *testing.T) {
	serverConn, clientConn := net.Pipe()
	defer clientConn.Close()
	socket := newConn(serverConn, bufio.NewReader(serverConn))
	defer socket.Close()
	socket.SetReadTimeout(120 * time.Millisecond)

	stopPing := make(chan struct{})
	defer close(stopPing)
	go func() {
		ticker := time.NewTicker(35 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stopPing:
				return
			case <-ticker.C:
				_ = socket.WritePing([]byte("hb"))
			}
		}
	}()

	clientErr := make(chan error, 1)
	go func() {
		reader := bufio.NewReader(clientConn)
		for i := 0; i < 6; i++ {
			opcode, payload, err := readServerFrame(reader)
			if err != nil {
				clientErr <- err
				return
			}
			if opcode != opcodePing {
				clientErr <- fmt.Errorf("opcode = %#x, want ping", opcode)
				return
			}
			if err := writeMaskedClientFrame(clientConn, opcodePong, payload); err != nil {
				clientErr <- err
				return
			}
		}
		clientErr <- writeMaskedClientFrame(clientConn, opcodeText, []byte("still-alive"))
	}()

	message, err := socket.ReadMessage()
	if err != nil {
		t.Fatalf("connection dropped despite pongs: %v", err)
	}
	if string(message) != "still-alive" {
		t.Fatalf("message = %q, want still-alive", message)
	}
	if err := <-clientErr; err != nil {
		t.Fatalf("client error: %v", err)
	}
}

func TestReadTimeoutDisconnectsSilentPeer(t *testing.T) {
	serverConn, clientConn := net.Pipe()
	defer clientConn.Close()
	socket := newConn(serverConn, bufio.NewReader(serverConn))
	defer socket.Close()
	socket.SetReadTimeout(60 * time.Millisecond)

	start := time.Now()
	if _, err := socket.ReadMessage(); err == nil {
		t.Fatal("expected read timeout error from silent peer")
	}
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("read timeout took too long: %s", elapsed)
	}
}

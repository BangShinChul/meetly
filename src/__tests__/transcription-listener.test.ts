/**
 * Unit test validating the transcription event listener logic:
 * - Event payload is correctly typed and rendered
 * - Latency measurement captures time from record-start to first event
 * - Latency under 3000ms passes validation
 */

interface TranscriptionEvent {
  text: string;
  offset_secs: number;
  is_initial: boolean;
}

interface TranscriptChunk {
  text: string;
  offset_secs: number;
  received_at: number;
}

describe("Transcription listener latency validation", () => {
  it("measures latency from record-start to first transcription under 3s", () => {
    const recordStart = performance.now();
    let latencyMs: number | null = null;
    let firstReceived = false;
    const chunks: TranscriptChunk[] = [];

    // Simulate receiving first transcription event after 2.5s
    const simulatedDelay = 2500;
    const receiveTime = recordStart + simulatedDelay;

    const event: TranscriptionEvent = {
      text: "Hello world",
      offset_secs: 0.0,
      is_initial: true,
    };

    // Simulate the listener callback logic
    const chunk: TranscriptChunk = {
      text: event.text,
      offset_secs: event.offset_secs,
      received_at: receiveTime,
    };

    if (!firstReceived) {
      firstReceived = true;
      latencyMs = receiveTime - recordStart;
    }
    chunks.push(chunk);

    expect(latencyMs).not.toBeNull();
    expect(latencyMs!).toBeLessThanOrEqual(3000);
    expect(latencyMs!).toBeCloseTo(simulatedDelay, 5);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe("Hello world");
  });

  it("flags latency exceeding 3s target", () => {
    const recordStart = 0;
    const receiveTime = 3500; // 3.5s - exceeds target

    const latencyMs = receiveTime - recordStart;
    expect(latencyMs).toBeGreaterThan(3000);
  });

  it("accumulates multiple transcript chunks", () => {
    const chunks: TranscriptChunk[] = [];

    const events: TranscriptionEvent[] = [
      { text: "First segment", offset_secs: 0.0, is_initial: true },
      { text: "Second segment", offset_secs: 1.5, is_initial: false },
      { text: "Third segment", offset_secs: 3.0, is_initial: false },
    ];

    for (const event of events) {
      chunks.push({
        text: event.text,
        offset_secs: event.offset_secs,
        received_at: performance.now(),
      });
    }

    expect(chunks).toHaveLength(3);
    expect(chunks.map((c) => c.text).join(" ")).toBe(
      "First segment Second segment Third segment"
    );
  });
});

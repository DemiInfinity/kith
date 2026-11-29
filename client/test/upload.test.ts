import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptFor, attachmentMarker, looksLikeImage, photoStateOf, photoStateWords, preflight, UPLOAD_LIMIT, uploadFile } from "../src/lib/upload";

afterEach(() => { vi.unstubAllGlobals(); });

describe("a photo waiting for the grown-up's OK", () => {
  it("reads the state from her message, and words it kindly", () => {
    expect(photoStateOf(JSON.stringify({ photo: { state: "waiting", name: "cat" } }))).toBe("waiting");
    expect(photoStateOf(JSON.stringify({ report: {} }))).toBeNull();
    expect(photoStateOf(JSON.stringify({ photo: { state: "nonsense" } }))).toBeNull();
    expect(photoStateOf("{not json \"photo\"")).toBeNull();
    expect(photoStateOf(null)).toBeNull();
    expect(photoStateWords("waiting", "Mum", "Pip")).toBe("Waiting for Mum to OK it");
    expect(photoStateWords("approved", "Mum", "Pip")).toMatch(/Mum OK’d it/);
    expect(photoStateWords("declined", "Mum", "Pip")).toMatch(/didn’t OK this one/);
    expect(photoStateWords("expired", "Mum", "Pip")).toMatch(/share it again/);
  });
});

describe("sharing a file in chat", () => {
  it("offers documents and photos (iPhone HEIC too) in the pickers", () => {
    expect(acceptFor("document")).toContain(".docx");
    expect(acceptFor("document")).not.toContain(".heic");
    expect(acceptFor("image")).toContain(".heic");
    expect(acceptFor("image")).toContain("image/heif");
  });
  it("says photos are off before uploading one, with the server's reason", () => {
    expect(looksLikeImage({ name: "IMG_0001.HEIC", type: "" })).toBe(true);
    expect(looksLikeImage({ name: "essay.pdf", type: "application/pdf" })).toBe(false);
    expect(preflight({ name: "IMG_0001.HEIC", type: "", size: 10 }, false, "Photos stay off for now.")).toBe("Photos stay off for now.");
    expect(preflight({ name: "IMG_0001.HEIC", type: "", size: 10 }, true, "")).toBeNull();
    expect(preflight({ name: "essay.pdf", type: "application/pdf", size: 10 }, false, "")).toBeNull();
    expect(preflight({ name: "big.pdf", type: "", size: UPLOAD_LIMIT + 1 }, true, "")).toMatch(/too big/);
    expect(preflight({ name: "x.txt", type: "", size: 0 }, true, "")).toMatch(/empty/);
  });
  it("shows the same marker as the server stores", () => {
    expect(attachmentMarker({ kind: "document", name: "essay.docx", text: "x", truncated: false })).toBe("📄 essay.docx");
    expect(attachmentMarker({ kind: "image", id: "abc", name: "IMG_0001", thumb: "", width: 1, height: 1 })).toBe("🖼️ IMG_0001");
  });

  it("sends the raw bytes with X-Kith and the file name, and reports progress", async () => {
    const sent: { headers: Record<string, string>; body?: unknown } = { headers: {} };
    class FakeXHR {
      status = 200; responseText = JSON.stringify({ kind: "document", name: "a.txt", text: "hi", truncated: false });
      upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
      onload?: () => void; withCredentials = false; timeout = 0;
      open() {}
      setRequestHeader(k: string, v: string) { sent.headers[k] = v; }
      send(b: unknown) { sent.body = b; this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 }); this.onload?.(); }
      abort() {}
    }
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    const seen: number[] = [];
    const blob = Object.assign(new Blob(["hello"]), { name: "my notes.txt" });
    const r = await uploadFile(blob, (p) => seen.push(p));
    expect(r).toMatchObject({ kind: "document", text: "hi" });
    expect(sent.headers["X-Kith"]).toBe("1");
    expect(sent.headers["X-Kith-Filename"]).toBe("my%20notes.txt");
    expect(sent.body).toBe(blob);
    expect(seen).toEqual([0.5]);
  });
  it("turns the server's refusal into its words", async () => {
    class FakeXHR {
      status = 403; responseText = JSON.stringify({ error: "I can't look at photos yet.", code: "images-off" });
      upload = {}; onload?: () => void; withCredentials = false; timeout = 0;
      open() {} setRequestHeader() {} send() { this.onload?.(); } abort() {}
    }
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    await expect(uploadFile(Object.assign(new Blob(["x"]), { name: "a.jpg" }), () => undefined)).rejects.toMatchObject({ message: "I can't look at photos yet.", code: "images-off" });
  });
});

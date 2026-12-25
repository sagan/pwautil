export function downloadText(content: string, filename: string, mime = "application/x-pem-file") {
  const blob = new Blob([content], { type: mime });
  downloadBlob(blob, filename);
}

export function downloadBytes(bytes: Uint8Array, filename: string, mime = "application/octet-stream") {
  const copy = new Uint8Array(new ArrayBuffer(bytes.length));
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  downloadBlob(blob, filename);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatCertDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const local = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const utc = date.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
  return `${local} (${utc})`;
}

export function getValidityStatus(
  notBefore: Date,
  notAfter: Date,
): { state: "valid" | "expired" | "notYetValid"; daysRemaining: number } {
  const now = Date.now();
  if (now < notBefore.getTime()) {
    return {
      state: "notYetValid",
      daysRemaining: Math.ceil((notBefore.getTime() - now) / 86400000),
    };
  }
  if (now > notAfter.getTime()) {
    return {
      state: "expired",
      daysRemaining: Math.ceil((now - notAfter.getTime()) / 86400000),
    };
  }
  return {
    state: "valid",
    daysRemaining: Math.floor((notAfter.getTime() - now) / 86400000),
  };
}

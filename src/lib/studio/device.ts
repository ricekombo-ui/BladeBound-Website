// A stable id and a human label for this browser, so the recordings catalogue can
// say which computer holds a file ("Daniel · Opera GX on Windows").

export function deviceId(): string {
  let id = localStorage.getItem("tw-device");
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) {
    id = crypto.randomUUID();
    localStorage.setItem("tw-device", id);
  }
  return id;
}

type Brands = { brands?: { brand: string }[]; platform?: string };

function browser() {
  const ua = navigator.userAgent;
  const brands = ((navigator as Navigator & { userAgentData?: Brands }).userAgentData?.brands ?? []).map(
    (b) => b.brand,
  );
  if (brands.includes("Opera GX")) return "Opera GX";
  if (/OPR\//.test(ua) || brands.includes("Opera")) return "Opera";
  if (/Edg\//.test(ua)) return "Edge";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return "Browser";
}

function system() {
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return "Windows";
  if (/Android/.test(ua)) return "Android";
  if (/iPhone|iPad/.test(ua)) return "iOS";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Linux/.test(ua)) return "Linux";
  return "this device";
}

export function deviceLabel(name: string): string {
  const who = name.trim().slice(0, 40) || "Someone";
  return `${who} · ${browser()} on ${system()}`.slice(0, 120);
}

import { notificationsApi } from "./api";

/**
 * Where push notifications stand for this browser:
 * - `unsupported` — no Push API at all;
 * - `needs-install` — iOS/iPadOS Safari, which offers push only to an app
 *   added to the Home Screen;
 * - `no-worker` — no service worker (the dev server, or a first visit before
 *   it installed);
 * - `denied` — the user blocked notifications for the site;
 * - `off` / `on` — whether this browser is subscribed with the backend.
 */
export type PushState =
  | "unsupported"
  | "needs-install"
  | "no-worker"
  | "denied"
  | "off"
  | "on";

/** True when the app runs as an installed PWA rather than in a browser tab. */
export function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isAppleMobile(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  if (!("serviceWorker" in navigator)) return undefined;
  return navigator.serviceWorker.getRegistration();
}

function urlBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** This browser's push subscription, if it has one. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await registration();
  return (await reg?.pushManager?.getSubscription()) ?? null;
}

/** Read where push stands, asking the backend whether it holds our subscription. */
export async function readPushState(): Promise<PushState> {
  if (!("Notification" in window) || !("PushManager" in window)) {
    return isAppleMobile() && !isStandalone() ? "needs-install" : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  const reg = await registration();
  if (!reg) return "no-worker";
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return "off";
  const res = await notificationsApi.status(sub.endpoint);
  return res.data.subscribed ? "on" : "off";
}

/** Send this browser's subscription to the backend (or refresh its language). */
async function register(sub: PushSubscription, language: string): Promise<void> {
  const json = sub.toJSON();
  await notificationsApi.subscribe({
    endpoint: sub.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
    language,
  });
}

/**
 * Ask for permission, subscribe with the backend's key and register.
 * Must run from a user gesture: iOS refuses the permission prompt otherwise.
 */
export async function enablePush(language: string): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const reg = await registration();
  if (!reg) return "no-worker";
  const { public_key } = (await notificationsApi.publicKey()).data;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToBytes(public_key),
    }));
  await register(sub, language);
  return "on";
}

/** Re-send the subscription so notifications follow a language change. */
export async function updatePushLanguage(language: string): Promise<void> {
  const sub = await currentSubscription();
  if (sub) await register(sub, language);
}

/** Unsubscribe this browser and forget it on the backend. */
export async function disablePush(): Promise<PushState> {
  const sub = await currentSubscription();
  if (sub) {
    await notificationsApi.unsubscribe(sub.endpoint);
    await sub.unsubscribe();
  }
  return "off";
}

/** Send the test notification to this browser. */
export async function sendTestPush(): Promise<number> {
  const sub = await currentSubscription();
  return (await notificationsApi.test(sub?.endpoint)).data.delivered;
}

/** Dismiss any code-request notification still showing (the code was given). */
export async function closeOtpNotifications(): Promise<void> {
  try {
    const reg = await registration();
    const shown = (await reg?.getNotifications?.()) ?? [];
    for (const notification of shown) {
      if (notification.tag.startsWith("fad-otp-")) notification.close();
    }
  } catch {
    // Best effort: a stale notification is harmless.
  }
}

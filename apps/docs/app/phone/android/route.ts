export const dynamic = "force-dynamic";

// Android ships separately from the CLI. Follow the same feeds as installed phones.
const feeds = [
  "https://raw.githubusercontent.com/KitsuneKode/kunai/published/android.json",
  "https://cdn.jsdelivr.net/gh/KitsuneKode/kunai@published/android.json",
];
const releases = "https://github.com/KitsuneKode/kunai/releases";

function redirect(location: string) {
  return new Response(null, {
    status: 307,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}

export async function GET(): Promise<Response> {
  for (const feed of feeds) {
    try {
      const response = await fetch(feed, { cache: "no-store", signal: AbortSignal.timeout(3000) });
      if (!response.ok) continue;
      const { version, url } = await response.json();
      if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) continue;
      const apk = `${releases}/download/android-v${version}/Kunai.apk`;
      if (url === apk) return redirect(apk);
    } catch {
      // A timeout or unreadable manifest leaves the next source available.
    }
  }
  return redirect(`${releases}?q=android-v`);
}

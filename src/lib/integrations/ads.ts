import "server-only";
import { sql } from "../data/sql";
import { PANCAKE_ADS_BATCH, pancakeAdsUrl, parseAdsResponse } from "./pancake";
import { channelToken } from "./store";

export interface AdInfo {
  id: string;
  name?: string;
  campaignName?: string;
}

/** Tên quảng cáo đã tra (theo ad_id); rỗng nếu chưa có bảng */
export async function adInfoMap(ids: (string | undefined)[]): Promise<Map<string, AdInfo>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (list.length === 0) return new Map();
  try {
    const rows = await (await sql()).query<{ id: string; name: string | null; campaign_name: string | null }>(
      "SELECT id, name, campaign_name FROM app.pancake_ad WHERE id = ANY($1::text[])",
      [list],
    );
    return new Map(rows.map((r) => [r.id, { id: r.id, name: r.name ?? undefined, campaignName: r.campaign_name ?? undefined }]));
  } catch {
    return new Map();
  }
}

/** "Tên quảng cáo · chiến dịch" (không có tên → undefined) */
export const adLabel = (a?: AdInfo) => (a?.name ? (a.campaignName && a.campaignName !== a.name ? `${a.name} · ${a.campaignName}` : a.name) : undefined);

/**
 * Tra tên các quảng cáo chưa có (hoặc tra cách đây > 1 ngày mà Pancake chưa có tên) qua Pancake API, lưu vào app.pancake_ad.
 * Gọi khi mở trang Lead; lỗi (chưa có token / không giải mã được / Pancake lỗi) thì bỏ qua.
 */
export async function refreshAdNames(opts: { limit?: number } = {}): Promise<number> {
  const s = await sql();
  const rows = await s.query<{ channel_id: string; ad_id: string }>(
    `SELECT DISTINCT ON (c.ad_id) c.channel_id, c.ad_id
       FROM app.chat_conversation c JOIN app.integration_channel ch ON ch.id = c.channel_id AND ch.token_enc IS NOT NULL
       LEFT JOIN app.pancake_ad a ON a.id = c.ad_id
      WHERE c.ad_id IS NOT NULL AND (a.id IS NULL OR (a.name IS NULL AND a.fetched_at < now() - interval '1 day'))
      ORDER BY c.ad_id, c.ad_clicked_at DESC NULLS LAST
      LIMIT ${Math.min(opts.limit ?? 60, 200)}`,
  );
  if (rows.length === 0) return 0;
  const byChannel = new Map<string, string[]>();
  for (const r of rows) byChannel.set(r.channel_id, [...(byChannel.get(r.channel_id) ?? []), r.ad_id]);
  let n = 0;
  for (const [channelId, ids] of byChannel) {
    let ch: { pageId: string; token: string } | null;
    try {
      ch = await channelToken(channelId);
    } catch {
      continue; // môi trường không có khoá giải mã
    }
    if (!ch) continue;
    for (let i = 0; i < ids.length; i += PANCAKE_ADS_BATCH) {
      const batch = ids.slice(i, i + PANCAKE_ADS_BATCH);
      try {
        const res = await fetch(pancakeAdsUrl(ch.pageId, ch.token, batch), { signal: AbortSignal.timeout(8_000), cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const ads = parseAdsResponse(await res.json());
        for (const id of batch) {
          const a = ads.find((x) => x.id === id);
          await s.query(
            `INSERT INTO app.pancake_ad (id, name, campaign_id, campaign_name, account_id, image_url, fetched_at) VALUES ($1, $2, $3, $4, $5, $6, now())
             ON CONFLICT (id) DO UPDATE SET name = COALESCE(EXCLUDED.name, app.pancake_ad.name), campaign_id = COALESCE(EXCLUDED.campaign_id, app.pancake_ad.campaign_id),
               campaign_name = COALESCE(EXCLUDED.campaign_name, app.pancake_ad.campaign_name), account_id = COALESCE(EXCLUDED.account_id, app.pancake_ad.account_id),
               image_url = COALESCE(EXCLUDED.image_url, app.pancake_ad.image_url), fetched_at = now()`,
            [id, a?.name ?? null, a?.campaignId ?? null, a?.campaignName ?? null, a?.accountId ?? null, a?.imageUrl ?? null],
          );
          if (a?.name) n++;
        }
      } catch {
        // Lỗi → đánh dấu đã tra để không gọi lại mỗi lần tải trang (thử lại sau 1 ngày)
        await s.query(
          `INSERT INTO app.pancake_ad (id, fetched_at) SELECT x, now() FROM unnest($1::text[]) x
           ON CONFLICT (id) DO UPDATE SET fetched_at = now()`,
          [batch],
        );
        break;
      }
    }
  }
  return n;
}

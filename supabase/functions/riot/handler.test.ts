import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createRiotHandler } from "./handler";
import { webcrypto } from "node:crypto";
import { decryptToken } from "./tokens";
const encryptionSecret = Buffer.alloc(32, 7).toString("base64");
let credential: { encrypted_token: string; updated_at: string } | null = null;

const id = "11111111-1111-4111-8111-111111111111";
const getUser = vi.fn(),
  provider = vi.fn(),
  rpc = vi.fn(),
  writes = vi.fn();
let member = true,
  available = true,
  cached: boolean | "no-level" = false;
const profile = () => ({
  id,
  owner_id: "owner",
  puuid: "verified-player",
  platform: "euw1",
  profile: {},
});
function table(name: string) {
  let operation = "select";
  const query = {
    delete: vi.fn(() => {
      writes(name, { deleted: true });
      operation = "write";
      return query;
    }),
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    insert: vi.fn((data: unknown) => {
      writes(name, data);
      operation = "write";
      return query;
    }),
    upsert: vi.fn((data: unknown) => {
      writes(name, data);
      operation = "write";
      return query;
    }),
    update: vi.fn((data: unknown) => {
      writes(name, data);
      operation = "write";
      return query;
    }),
    single: vi.fn(async () => ({ data: { id }, error: null })),
    maybeSingle: vi.fn(async () => ({
      data:
        name === "owner_memberships"
          ? member
            ? { enabled: true }
            : null
          : name === "league_profiles"
            ? available
              ? profile()
              : null
            : name === "riot_credentials"
              ? credential
              : null,
      error: null,
    })),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({
        data:
          operation === "write"
            ? null
            : name === "league_matches" && cached
              ? [{ match_id: "EUW1_1", level: cached === "no-level" ? null : 10 }]
              : [],
        error: null,
      }).then(resolve),
  };
  return query;
}
const sleepLog: number[] = [];
const handler = createRiotHandler({
  env: (key) =>
    key === "RIOT_TOKEN_ENCRYPTION_KEY"
      ? encryptionSecret
      : key === "RIOT_API_KEY"
        ? "private-riot-key"
        : "backend",
  createClient: () =>
    ({ auth: { getUser }, from: table, rpc }) as unknown as SupabaseClient,
  fetch: provider,
  sleep: async (ms: number) => {
    sleepLog.push(ms);
  },
  crypto: webcrypto as unknown as Crypto,
});
const request = (body: unknown, jwt = "owner-jwt") =>
  handler(
    new Request("https://example.test/riot", {
      method: "POST",
      headers: jwt ? { Authorization: `Bearer ${jwt}` } : {},
      body: JSON.stringify(body),
    }),
  );
beforeEach(() => {
  vi.clearAllMocks();
  sleepLog.length = 0;
  credential = null;
  member = true;
  available = true;
  cached = false;
  getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
  rpc.mockImplementation(async (name) => ({
    data: name === "reserve_riot_request" ? 0 : true,
    error: null,
  }));
  provider.mockImplementation(
    async (url: string) =>
      new Response(
        JSON.stringify(
          url.includes("/ids?")
            ? ["EUW1_1"]
            : url.includes("/matches/EUW1_1")
              ? {
                  metadata: { matchId: "EUW1_1" },
                  info: {
                    queueId: 420,
                    gameCreation: 123,
                    gameDuration: 1200,
                    gameVersion: "16.17",
                    participants: [
                      {
                        puuid: "verified-player",
                        championId: 103,
                        kills: 3,
                        summonerLevel: 150,
                        unusedPrivateField: "omit",
                      },
                    ],
                  },
                }
              : url.includes("/summoners/")
                ? { profileIconId: 1, summonerLevel: 10 }
                : url.includes("/entries/")
                  ? []
                  : {
                      puuid: "verified-player",
                      gameName: "A Name",
                      tagLine: "EUW",
                    },
        ),
      ),
  );
});
it("rejects anonymous, invalid JWT and disabled owners before accessing Riot", async () => {
  expect((await request({ action: "connect" }, "")).status).toBe(401);
  getUser.mockResolvedValueOnce({ data: { user: null }, error: {} });
  expect((await request({ action: "connect" })).status).toBe(401);
  member = false;
  expect((await request({ action: "connect" })).status).toBe(403);
  expect(provider).not.toHaveBeenCalled();
});
it("ignores a supplied owner and uses verified identity, encoded Riot ID and regional/platform hosts", async () => {
  const response = await request({
    action: "connect",
    platform: "euw1",
    riotId: "A Name#EUW",
    ownerId: "attacker",
  });
  expect(response.status).toBe(200);
  expect(provider.mock.calls[0][0]).toBe(
    "https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/A%20Name/EUW",
  );
  expect(provider.mock.calls[1][0]).toContain(
    "https://euw1.api.riotgames.com/lol/summoner/",
  );
  expect(writes.mock.calls[0][1].owner_id).toBe("owner");
  expect(JSON.stringify(await response.json())).not.toContain(
    "private-riot-key",
  );
});
it("rejects invalid regions and mismatched Riot accounts without saving a profile", async () => {
  expect(
    (
      await request({
        action: "connect",
        platform: "https://evil.test",
        riotId: "A#B",
      })
    ).status,
  ).toBe(400);
  provider.mockResolvedValueOnce(
    new Response(
      JSON.stringify({ puuid: "someone", gameName: "Other", tagLine: "EUW" }),
    ),
  );
  expect(
    (
      await request({
        action: "connect",
        platform: "euw1",
        riotId: "A Name#EUW",
      })
    ).status,
  ).toBe(502);
  expect(writes).not.toHaveBeenCalled();
});
it("rejects cross-owner profile access before Riot requests", async () => {
  available = false;
  expect(
    (await request({ action: "sync", profileId: id, start: 0 })).status,
  ).toBe(404);
  expect(provider).not.toHaveBeenCalled();
});
it("stores API match fields idempotently, strips unused fields and advances the cursor only on a completed page", async () => {
  const response = await request({ action: "sync", profileId: id, start: 0 });
  expect(await response.json()).toEqual({
    nextStart: 1,
    hasMore: false,
    saved: 1,
  });
  const stored = writes.mock.calls.find(
    (call) => call[0] === "league_matches",
  )![1];
  expect(stored.match.participants[0]).toEqual({
    puuid: "verified-player",
    championId: 103,
    kills: 3,
    summonerLevel: 150,
  });
  expect(rpc).toHaveBeenCalledWith("complete_league_sync", {
    p_profile: id,
    p_owner: "owner",
    p_cursor: 1,
  });
  expect(writes).toHaveBeenLastCalledWith("league_profiles", {
    sync_until: null,
  });
});
it("does not refetch immutable cached matches", async () => {
  cached = true;
  expect(
    (await request({ action: "sync", profileId: id, start: 5 })).status,
  ).toBe(200);
  expect(provider).toHaveBeenCalledTimes(1);
});
it("fetches a cached game once more when it was saved without account levels", async () => {
  cached = "no-level";
  expect(
    (await request({ action: "sync", profileId: id, start: 5 })).status,
  ).toBe(200);
  expect(provider).toHaveBeenCalledTimes(2);
  const stored = writes.mock.calls.find(
    (call) => call[0] === "league_matches",
  )![1];
  expect(stored.match.participants[0].summonerLevel).toBe(150);
});
it("opens another player by account id without saving anything", async () => {
  const puuid = "p".repeat(78);
  const response = await request({
    action: "view-player",
    platform: "euw1",
    puuid,
    ownerId: "attacker",
  });
  expect(response.status).toBe(200);
  expect((await response.json()).profile).toMatchObject({
    gameName: "A Name",
    summonerLevel: 10,
  });
  expect(provider.mock.calls[0][0]).toBe(
    `https://europe.api.riotgames.com/riot/account/v1/accounts/by-puuid/${puuid}`,
  );
  expect(writes).not.toHaveBeenCalled();
});
it("finds a player by Riot ID without saving anything", async () => {
  const puuid = "p".repeat(78);
  const fallback = provider.getMockImplementation()!;
  provider.mockImplementation(async (url: string) =>
    url.includes("/by-riot-id/")
      ? new Response(
          JSON.stringify({ puuid, gameName: "A Name", tagLine: "EUW" }),
        )
      : fallback(url),
  );
  const response = await request({
    action: "find-player",
    platform: "euw1",
    riotId: " a name#euw ",
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.puuid).toBe(puuid);
  expect(body.profile).toMatchObject({ gameName: "A Name", summonerLevel: 10 });
  expect(provider.mock.calls[0][0]).toBe(
    "https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/a%20name/euw",
  );
  expect(writes).not.toHaveBeenCalled();
});
it("rejects malformed Riot IDs and regions before asking Riot", async () => {
  for (const bad of [{ riotId: "NoTag" }, { riotId: "a#b#c" }, { riotId: 5 }])
    expect(
      (await request({ action: "find-player", platform: "euw1", ...bad }))
        .status,
    ).toBe(400);
  expect(
    (await request({ action: "find-player", platform: "xx", riotId: "a#b" }))
      .status,
  ).toBe(400);
  expect(provider).not.toHaveBeenCalled();
});
it("returns another player's games, skipping ones the browser already has, without saving", async () => {
  const puuid = "verified-player".padEnd(30, "x");
  provider.mockImplementation(async (url: string) =>
    url.includes("/ids?")
      ? new Response(JSON.stringify(["EUW1_1", "EUW1_2"]))
      : new Response(
          JSON.stringify({
            metadata: { matchId: url.split("/matches/")[1] },
            info: {
              queueId: 420,
              gameCreation: 1,
              gameDuration: 1200,
              gameVersion: "16.17",
              participants: [{ puuid, summonerLevel: 77, secret: "omit" }],
            },
          }),
        ),
  );
  const response = await request({
    action: "view-matches",
    platform: "euw1",
    puuid,
    start: 5,
    known: ["EUW1_1"],
  });
  const body = await response.json();
  expect(body.ids).toEqual(["EUW1_1", "EUW1_2"]);
  expect(body.matches).toHaveLength(1);
  expect(body.matches[0].id).toBe("EUW1_2");
  expect(body.matches[0].participants[0]).toEqual({ puuid, summonerLevel: 77 });
  expect(body).toMatchObject({ nextStart: 7, hasMore: false });
  expect(provider.mock.calls[0][0]).toContain("/ids?start=5&count=5");
  expect(writes).not.toHaveBeenCalled();
});
it("returns current ranks for a scoreboard without saving anything", async () => {
  const a = "a".repeat(78),
    b = "b".repeat(78);
  const fallback = provider.getMockImplementation()!;
  provider.mockImplementation(async (url: string) =>
    url.includes(`/entries/by-puuid/${a}`)
      ? new Response(
          JSON.stringify([
            {
              queueType: "RANKED_SOLO_5x5",
              tier: "GOLD",
              rank: "II",
              leaguePoints: 56,
              wins: 12,
              losses: 8,
              puuid: a,
            },
          ]),
        )
      : url.includes(`/entries/by-puuid/${b}`)
        ? new Response("{}", { status: 404 })
        : fallback(url),
  );
  const response = await request({
    action: "match-ranks",
    platform: "euw1",
    puuids: [a, b],
  });
  expect(response.status).toBe(200);
  const { ranks } = await response.json();
  expect(ranks[a]).toEqual([
    {
      queueType: "RANKED_SOLO_5x5",
      tier: "GOLD",
      rank: "II",
      leaguePoints: 56,
      wins: 12,
      losses: 8,
    },
  ]);
  expect(b in ranks).toBe(false);
  expect(writes).not.toHaveBeenCalled();
});
it("rejects malformed rank lookups before asking Riot", async () => {
  for (const puuids of [[], ["short"], "x", Array(11).fill("p".repeat(78))])
    expect(
      (await request({ action: "match-ranks", platform: "euw1", puuids }))
        .status,
    ).toBe(400);
  expect(provider).not.toHaveBeenCalled();
});
it("rejects malformed player lookups before asking Riot", async () => {
  for (const bad of ["short", "../etc/passwd", 7, undefined])
    expect(
      (await request({ action: "view-player", platform: "euw1", puuid: bad }))
        .status,
    ).toBe(400);
  const puuid = "p".repeat(78);
  for (const extra of [
    { start: -1 },
    { start: 1.5 },
    { known: ["bad id"] },
    { known: "EUW1_1" },
  ])
    expect(
      (
        await request({
          action: "view-matches",
          platform: "euw1",
          puuid,
          ...extra,
        })
      ).status,
    ).toBe(400);
  expect(provider).not.toHaveBeenCalled();
});
it("releases the sync lock on rate limits and does not advance the cursor or echo secrets", async () => {
  provider.mockResolvedValueOnce(
    new Response("{}", { status: 429, headers: { "Retry-After": "60" } }),
  );
  const response = await request({ action: "sync", profileId: id, start: 5 });
  expect(response.status).toBe(429);
  expect(await response.text()).toContain("60 seconds");
  expect(rpc.mock.calls.some((c) => c[0] === "complete_league_sync")).toBe(
    false,
  );
  expect(writes).toHaveBeenLastCalledWith("league_profiles", {
    sync_until: null,
  });
});
it("returns a safe key-expiry message and respects profile sync exclusion", async () => {
  provider.mockImplementation(
    async () => new Response("private-riot-key", { status: 403 }),
  );
  const response = await request({ action: "sync", profileId: id, start: 0 });
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private-riot-key");
  rpc.mockImplementation(async (name) => ({
    data: name === "claim_league_sync" ? false : 0,
    error: null,
  }));
  expect(
    (await request({ action: "sync", profileId: id, start: 0 })).status,
  ).toBe(409);
});

it("verifies a personal token before saving only encrypted data under the verified owner", async () => {
  const token = "RGAPI-" + "a".repeat(36);
  const response = await request({
    action: "save-token",
    token,
    platform: "euw1",
    ownerId: "attacker",
  });
  expect(response.status).toBe(200);
  expect(provider.mock.calls[0][0]).toBe(
    "https://euw1.api.riotgames.com/lol/status/v4/platform-data",
  );
  expect(provider.mock.calls[0][1].headers["X-Riot-Token"]).toBe(token);
  const stored = writes.mock.calls.find((c) => c[0] === "riot_credentials")![1];
  expect(stored.owner_id).toBe("owner");
  expect(JSON.stringify(stored)).not.toContain(token);
  expect(
    await decryptToken(
      stored.encrypted_token,
      encryptionSecret,
      webcrypto as unknown as Crypto,
    ),
  ).toBe(token);
  expect(await response.text()).not.toContain(token);
  credential = {
    encrypted_token: stored.encrypted_token,
    updated_at: "2026-11-10",
  };
  const status = await request({ action: "token-status" });
  expect(await status.json()).toEqual({
    configured: true,
    sharedDefault: true,
    updatedAt: "2026-11-10",
  });
  const sync = await request({ action: "sync", profileId: id, start: 0 });
  expect(sync.status).toBe(200);
  expect(provider.mock.calls.at(-1)![1].headers["X-Riot-Token"]).toBe(token);
});
it("saves a replacement with a propagation warning when Riot hasn't accepted it yet", async () => {
  provider.mockImplementation(
    async () => new Response("do-not-echo", { status: 403 }),
  );
  const response = await request({
    action: "save-token",
    token: "RGAPI-" + "b".repeat(36),
    platform: "euw1",
  });
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.verified).toBe(false);
  expect(result.warning).toContain("a few minutes");
  expect(JSON.stringify(result)).not.toContain("do-not-echo");
  const stored = writes.mock.calls.find((c) => c[0] === "riot_credentials")![1];
  expect(
    await decryptToken(
      stored.encrypted_token,
      encryptionSecret,
      webcrypto as unknown as Crypto,
    ),
  ).toBe("RGAPI-" + "b".repeat(36));
});
it("removes only the verified owner token and never calls Riot for status or removal", async () => {
  expect(
    (await request({ action: "remove-token", ownerId: "attacker" })).status,
  ).toBe(200);
  expect(writes).toHaveBeenCalledWith("riot_credentials", { deleted: true });
  expect(provider).not.toHaveBeenCalled();
});

it("rides out short rate limits, 5xx blips and a new key's first rejections like the desktop client", async () => {
  provider
    .mockResolvedValueOnce(new Response("{}", { status: 403 }))
    .mockResolvedValueOnce(
      new Response("{}", { status: 429, headers: { "Retry-After": "3" } }),
    )
    .mockResolvedValueOnce(new Response("{}", { status: 503 }));
  const response = await request({ action: "sync", profileId: id, start: 0 });
  expect(response.status).not.toBe(429);
  expect(provider.mock.calls.length).toBeGreaterThan(3);
  expect(sleepLog).toEqual(expect.arrayContaining([2000, 3000, 1500]));
});
it("hands a long rate-limit wait back with retryAfter instead of holding the worker", async () => {
  provider.mockImplementation(
    async () =>
      new Response("{}", { status: 429, headers: { "Retry-After": "90" } }),
  );
  const response = await request({ action: "sync", profileId: id, start: 0 });
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({ retryAfter: 90 });
  expect(provider).toHaveBeenCalledTimes(1);
});
it("reports a live game with only champions, teams and spells", async () => {
  provider.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          gameQueueConfigId: 420,
          gameStartTime: 1700000000000,
          participants: [
            {
              puuid: "verified-player",
              teamId: 100,
              championId: 103,
              spell1Id: 4,
              spell2Id: 14,
              riotId: "Me#EUW",
            },
            {
              puuid: "ally-puuid",
              teamId: 100,
              championId: 64,
              spell1Id: 4,
              spell2Id: 11,
              riotId: "Ally#EUW",
            },
            {
              puuid: "enemy-puuid",
              teamId: 200,
              championId: 238,
              spell1Id: 4,
              spell2Id: 14,
              riotId: "Enemy#EUW",
            },
          ],
        }),
      ),
  );
  const response = await request({ action: "live-game", profileId: id });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toEqual({
    inGame: true,
    queueId: 420,
    gameStartTime: 1700000000000,
    championId: 103,
    allies: [
      { championId: 103, spells: [4, 14] },
      { championId: 64, spells: [4, 11] },
    ],
    enemies: [{ championId: 238, spells: [4, 14] }],
  });
  expect(JSON.stringify(body)).not.toMatch(/puuid|EUW/);
  expect(provider.mock.calls[0][0]).toBe(
    "https://euw1.api.riotgames.com/lol/spectator/v5/active-games/by-summoner/verified-player",
  );
  // A live check never takes the sync lock.
  expect(rpc).not.toHaveBeenCalledWith("claim_league_sync", expect.anything());
});
it("answers not in game when Riot has no live game, and rejects a game without the player", async () => {
  provider.mockResolvedValueOnce(new Response("{}", { status: 404 }));
  const response = await request({ action: "live-game", profileId: id });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ inGame: false });
  provider.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        participants: [{ puuid: "someone", teamId: 100, championId: 1 }],
      }),
    ),
  );
  expect((await request({ action: "live-game", profileId: id })).status).toBe(
    502,
  );
  available = false;
  expect((await request({ action: "live-game", profileId: id })).status).toBe(
    404,
  );
});

const gameResponse = (matchId: string) =>
  new Response(
    JSON.stringify({
      metadata: { matchId },
      info: {
        gameCreation: 1,
        participants: [{ puuid: "verified-player", summonerLevel: 1 }],
      },
    }),
  );
it("lists 20 games per call, downloads at most 10 and resumes at the first one left", async () => {
  cached = true; // EUW1_1 is saved already
  const ids = Array.from({ length: 20 }, (_, i) => `EUW1_${i + 1}`);
  provider.mockImplementation(async (url: string) =>
    url.includes("/ids?")
      ? new Response(JSON.stringify(ids))
      : gameResponse(url.split("/matches/")[1]),
  );
  const response = await request({ action: "sync", profileId: id, start: 40 });
  // Ten new games after the saved one, so 11 of the page are done.
  expect(await response.json()).toEqual({
    nextStart: 51,
    hasMore: true,
    saved: 10,
  });
  expect(provider.mock.calls[0][0]).toContain("start=40&count=20");
  expect(provider).toHaveBeenCalledTimes(11);
});
it("keeps the games that arrived when another in the page fails", async () => {
  provider.mockImplementation(async (url: string) =>
    url.includes("/ids?")
      ? new Response(JSON.stringify(["EUW1_1", "EUW1_2"]))
      : url.endsWith("EUW1_1")
        ? new Response("{}", { status: 404 })
        : gameResponse("EUW1_2"),
  );
  const response = await request({ action: "sync", profileId: id, start: 0 });
  expect(response.status).toBe(404);
  expect(
    writes.mock.calls.filter((c) => c[0] === "league_matches"),
  ).toHaveLength(1);
  expect(rpc.mock.calls.some((c) => c[0] === "complete_league_sync")).toBe(
    false,
  );
});
it("paces each Riot host separately and never sends the key to the database", async () => {
  await request({ action: "connect", platform: "euw1", riotId: "A Name#EUW" });
  const buckets = rpc.mock.calls
    .filter((c) => c[0] === "reserve_riot_request")
    .map((c) => c[1].p_bucket);
  expect(buckets.map((b) => b.split(":")[1])).toEqual([
    "europe",
    "euw1",
    "euw1",
  ]);
  expect(new Set(buckets.map((b) => b.split(":")[0])).size).toBe(1);
  expect(JSON.stringify(rpc.mock.calls)).not.toContain("private-riot-key");
});

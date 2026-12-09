import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { CollectedPlace, Guardrail, KnowledgeChunk, Store } from "../../types/index.ts";
import { searchKnowledge } from "../knowledge/search.ts";
import { buildComparison, daysSince } from "../metrics/comparison.ts";
import { runChat, type ChatEvent, type Generate } from "./chat.ts";
import { classifyQuestion, topicSignals } from "./intent.ts";
import { MarkerFilter, parseOutput } from "./output.ts";
import { buildPrompt, buildSystemPrompt } from "./prompt.ts";
import { FAQ } from "../sample-chat.ts";

const chunks = JSON.parse(readFileSync("data/knowledge/principles.json", "utf-8")) as KnowledgeChunk[];
const guardrails = JSON.parse(readFileSync("data/knowledge/guardrails.json", "utf-8")) as Guardrail[];

function store(over: Partial<Store> = {}): Store {
  return {
    placeId: "a", name: "우리 가게", category: "헬스장", tabs: ["예약"], amenities: ["주차"], representativeKeywords: [],
    coupons: [], industry: "헬스장", visitorReviewCount: 200, blogReviewCount: 10, rating: 4.9, intro: "소개글", hasBookingTab: true, ...over,
  };
}
function place(s: Store): CollectedPlace {
  return { store: s, keywordStats: [], reviews: [], collectedAt: "2026-10-10T00:00:00Z", source: "mock" };
}
async function collect(gen: AsyncGenerator<ChatEvent>) {
  const events: ChatEvent[] = [];
  for await (const e of gen) events.push(e);
  return events;
}

test("질문 분류: 자주 묻는 질문 4개가 각자 의도로 분류된다", () => {
  const intents = FAQ.map((q) => classifyQuestion(q).intent);
  assert.deepEqual(intents, ["new_customer", "retention", "strength_promotion", "complaint_improve"]);
  assert.ok(FAQ.every((q) => classifyQuestion(q).type === "실행안 생성"));
});

test("질문 분류: 판단을 구하는 질문은 판단 보조형, 이유를 묻는 질문은 진단 설명형", () => {
  assert.equal(classifyQuestion("쿠폰을 뿌려도 될까요?").type, "판단 보조");
  assert.equal(classifyQuestion("리뷰가 왜 적은 건가요?").type, "진단 설명");
  assert.equal(classifyQuestion("안녕하세요").intent, null);
});

test("지식 검색: 신호가 맞는 조각만, 묶음 가중치가 높은 순으로 최대 3개", () => {
  const tiers = [
    { signals: ["retention"], weight: 3 },
    { signals: ["coupon_missing"], weight: 1 },
  ];
  const found = searchKnowledge(chunks, { tiers, industry: "헬스장" });
  assert.ok(found.length <= 3 && found.length > 0);
  assert.ok(found.every((c) => c.signalTypes.some((s) => s === "retention" || s === "coupon_missing")));
  const both = chunks.filter((c) => c.signalTypes.includes("retention") && c.signalTypes.includes("coupon_missing")).map((c) => c.id);
  assert.ok(both.includes(found[0].id)); // 두 묶음에 모두 걸린 조각이 먼저 나온다
  assert.deepEqual(searchKnowledge(chunks, { tiers: [{ signals: ["없는_신호"], weight: 1 }], industry: "헬스장" }), []);
});

test("지식 검색: 질문에 쿠폰이 나오면 쿠폰 조각이 비교 사실(리뷰 수)보다 먼저 나온다", () => {
  const tiers = [
    { signals: topicSignals("쿠폰을 뿌려도 될까요?"), weight: 2 },
    { signals: ["review_count_low"], weight: 1 },
  ];
  const found = searchKnowledge(chunks, { tiers, industry: "헬스장" });
  assert.ok(found[0].signalTypes.some((s) => ["coupon_missing", "coupon_exists_retention_low", "promotion_timing"].includes(s)));
});

test("지식 검색: 불편 개선 질문은 의도 조각이 단순 주제어 조각보다 먼저 나온다", () => {
  const q = "리뷰의 불편 사항을 어떻게 개선하면 좋을까요?";
  const tiers = [
    { signals: ["complaint_improve"], weight: 3 },
    { signals: topicSignals(q), weight: 2 },
    { signals: ["review_count_low"], weight: 1 },
  ];
  const found = searchKnowledge(chunks, { tiers, industry: "헬스장" });
  assert.ok(found.slice(0, 3).every((c) => c.signalTypes.includes("complaint_improve") || c.id.startsWith("K-trust")));
  assert.ok(found[0].signalTypes.includes("complaint_improve"));
});

test("비교: 9개 항목을 두 가게 값으로 나란히 놓고, 판정·평균은 만들지 않는다", () => {
  const c = buildComparison(store(), store({ name: "1위 가게", rating: 4.8, visitorReviewCount: 400, coupons: ["쿠폰"] }), "2026-10-10T00:00:00Z");
  assert.equal(c.rows.length, 9);
  assert.deepEqual(c.rows[1], { item: "방문자 리뷰 수", mine: "200", top: "400" });
  assert.deepEqual(c.rows[5], { item: "쿠폰", mine: "없음", top: "있음" });
  assert.deepEqual(c.rows[7], { item: "네이버페이", mine: "수집 전", top: "수집 전" });
  assert.ok(c.signalTags.includes("coupon_missing") && c.signalTags.includes("review_count_low"));
});

test("비교: 1위 가게가 없으면 비교 대상 없음으로 표시한다", () => {
  const c = buildComparison(store(), undefined, "2026-10-10T00:00:00Z");
  assert.ok(c.rows.every((r) => r.top === "비교 대상 없음"));
  assert.equal(c.topName, undefined);
});

test("새소식 경과일은 수집 시점 기준이다", () => {
  assert.equal(daysSince("2026-10-01T00:00:00Z", "2026-10-10T12:00:00Z"), 9);
  assert.equal(daysSince(undefined, "2026-10-10T00:00:00Z"), undefined);
  const c = buildComparison(
    store({ lastNewsDate: "2026-08-01T00:00:00Z" }),
    store({ name: "1위", lastNewsDate: "2026-10-05T00:00:00Z" }),
    "2026-10-10T00:00:00Z",
  );
  assert.equal(c.rows[8].top, "5일 전");
  assert.ok(c.signalTags.includes("news_inactive"));
});

test("프롬프트: 공통 규칙, 가드레일 전부, 비교 사실, 지식 ID가 들어간다", () => {
  const comparison = buildComparison(store(), store({ name: "1위 가게" }), "2026-10-10T00:00:00Z");
  const p = buildPrompt({ question: "질문", type: "판단 보조", storeName: "우리 가게", industry: "헬스장", comparison, chunks: chunks.slice(0, 2), guardrails });
  for (const g of guardrails) assert.ok(p.system.includes(g.id), `${g.id} 누락`);
  assert.ok(p.system.includes("점수, 순위"));
  assert.ok(p.system.includes("결론(해도 된다/안 된다)을 내리지 않는다"));
  assert.ok(p.user.includes("| 별점 | 4.9 | 4.9 |"));
  assert.ok(p.user.includes(`[${chunks[0].id}]`));
});

test("출력 표시: 본문과 [[근거]]·[[확인]] 줄을 나눈다", () => {
  const out = parseOutput("본문이에요.\n\n[[근거: K-trust-01, K-trust-01, 엉터리]]\n[[확인: 지금 쿠폰이 있나요? | 네 | 아니요]]");
  assert.equal(out.answer, "본문이에요.");
  assert.deepEqual(out.usedIds, ["K-trust-01"]);
  assert.deepEqual(out.confirm, { question: "지금 쿠폰이 있나요?", buttons: ["네", "아니요"] });
});

test("스트리밍 필터: 표시 줄은 조각이 어떻게 쪼개져도 화면으로 새지 않는다", () => {
  const text = "첫 문장이에요. 둘째 문장이에요.\n[[근거: K-trust-01]]\n[[확인: 질문 | 네]]";
  for (const size of [1, 3, 7, text.length]) {
    const f = new MarkerFilter();
    let shown = "";
    for (let i = 0; i < text.length; i += size) shown += f.push(text.slice(i, i + size));
    assert.equal(shown.trim(), "첫 문장이에요. 둘째 문장이에요.", `조각 크기 ${size}`);
  }
});

test("스트리밍 필터: '[동네명]'처럼 대괄호 하나로 시작하는 본문 줄은 지우지 않는다", () => {
  const text = "예시 문구예요.\n[동네명] 헬스장, 처음이어도 괜찮아요.\n- 목록\n[[근거: K-trust-01]]";
  for (const size of [1, 2, 5, text.length]) {
    const f = new MarkerFilter();
    let shown = "";
    for (let i = 0; i < text.length; i += size) shown += f.push(text.slice(i, i + size));
    assert.equal(shown.trim(), "예시 문구예요.\n[동네명] 헬스장, 처음이어도 괜찮아요.\n- 목록", `조각 크기 ${size}`);
  }
});

test("프롬프트: 답변 길이와 마크다운 범위를 정해 준다", () => {
  const system = buildSystemPrompt("실행안 생성", []);
  assert.match(system, /700자/);
  assert.match(system, /제목\(#\)과 표는 쓰지 않는다/);
});

test("챗봇: 검색 결과에 없는 지식 ID는 근거 카드에서 걸러진다", async () => {
  const mine = place(store());
  const top = place(store({ placeId: "b", name: "1위 가게", coupons: ["쿠폰"] }));
  const retrieved = searchKnowledge(chunks, {
    tiers: [{ signals: ["retention"], weight: 3 }, { signals: ["coupon_missing"], weight: 1 }],
    industry: "헬스장",
  });
  const real = retrieved[0].id;
  const generate: Generate = async function* () {
    yield "재방문을 늘리는 방법이에요.\n";
    yield `[[근거: ${real}, K-fake-99]]`;
  };
  const events = await collect(runChat({ question: "재방문을 유도하려면 어떤 전략을 써야 하나요?", place: mine, competitors: [top], knowledge: { chunks, guardrails }, generate }));
  const done = events.at(-1);
  assert.equal(done?.type, "done");
  if (done?.type !== "done") return;
  assert.deepEqual(done.evidence.map((e) => e.knowledgeId), [real]);
  assert.equal(events.filter((e) => e.type === "delta").map((e) => (e as { text: string }).text).join("").trim(), "재방문을 늘리는 방법이에요.");
  assert.equal(done.confirm, undefined);
});

test("챗봇: 판단 보조형은 확인 카드로 끝난다 (LLM이 빠뜨리면 기본 확인 카드)", async () => {
  const generate: Generate = async function* () {
    yield "근거만 정리해 드릴게요.";
  };
  const events = await collect(runChat({ question: "쿠폰을 뿌려도 될까요?", place: place(store()), competitors: [], knowledge: { chunks, guardrails }, generate }));
  const done = events.at(-1);
  assert.equal(done?.type, "done");
  if (done?.type === "done") assert.ok(done.confirm && done.confirm.buttons.length === 3);
});

test("LLM_PROVIDER=openai 는 OPENAI_API_KEY 가 있을 때만 OpenAI 를 고른다 (스트리밍 응답을 글자로 내보냄)", async () => {
  const { selectGenerate } = await import("./index.ts");
  assert.equal(selectGenerate({ LLM_PROVIDER: "openai" } as unknown as NodeJS.ProcessEnv), null);
  const gen = selectGenerate({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "test-key", LLM_MODEL: "gpt-4.1" } as unknown as NodeJS.ProcessEnv);
  assert.ok(gen);

  const sse = [
    'data: {"choices":[{"delta":{"content":"안녕"}}]}',
    'data: {"choices":[{"delta":{"content":"하세요"},"finish_reason":"length"}]}',
    "data: [DONE]",
    "",
  ].join("\n");
  const realFetch = globalThis.fetch;
  let sent: { model?: string; messages?: unknown[] } = {};
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return new Response(sse, { status: 200 });
  }) as typeof fetch;
  try {
    let out = "";
    for await (const t of gen!({ system: "S", user: "U" })) out += t;
    assert.equal(sent.model, "gpt-4.1");
    assert.equal(sent.messages?.length, 2);
    assert.ok(out.startsWith("안녕하세요"));
    assert.ok(out.includes("답변이 길어서")); // 길이 제한 안내
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ── 답변 품질 개선 (feature/chat-quality) ──

test("가게 자료: 소개글 원문·키워드 비율(참여 인원 기준)·최신 리뷰가 들어가고, 수집 못 한 항목은 '확인 전'", async () => {
  const { buildStoreFacts } = await import("./store-context.ts");
  const p = place(store({ intro: "역 앞 24시간 헬스장", keywordParticipants: 50, unchecked: ["representativeKeywords"] }));
  p.keywordStats = [{ keyword: "기구가 좋아요", count: 20, ratio: 0.1 }];
  p.reviews = [
    { body: "예전 리뷰", createdDate: "2026-09-01", votedKeywords: [], source: "mock" },
    { body: "샤워실이 깨끗해요", createdDate: "2026-10-01", votedKeywords: [], hasOwnerReply: true, source: "mock" },
  ];
  const facts = buildStoreFacts(p);
  assert.match(facts, /역 앞 24시간 헬스장/);
  assert.match(facts, /대표 키워드: 확인 전/);
  assert.match(facts, /기구가 좋아요: 20명 \(40%\)/); // 20 ÷ 50, 저장된 ratio(10%)가 아니라 참여 인원 기준
  assert.match(facts, /수집한 리뷰 2개 중 최신 2개, 사장님 답글 있는 리뷰 1개/);
  assert.ok(facts.indexOf("샤워실이 깨끗해요") < facts.indexOf("예전 리뷰")); // 최신순
});

test("가게 자료: 리뷰가 없으면 리뷰를 근거로 말하지 않게 안내한다", async () => {
  const { buildStoreFacts } = await import("./store-context.ts");
  assert.match(buildStoreFacts(place(store())), /리뷰 원문: 수집 전/);
});

test("프롬프트: 가게 자료가 사용자 메시지에 들어가고, 구체성 원칙이 시스템 프롬프트에 있다", () => {
  const p = place(store({ intro: "역 앞 24시간 헬스장" }));
  const prompt = buildPrompt({
    question: "새소식 뭐 올리지?", type: "실행안 생성", storeName: "우리 가게", industry: "헬스장",
    comparison: buildComparison(p.store, undefined, p.collectedAt), chunks: [], guardrails, storeFacts: "소개글: \"역 앞 24시간 헬스장\"",
  });
  assert.match(prompt.user, /\[우리 가게 자료\][\s\S]*역 앞 24시간 헬스장/);
  assert.match(prompt.system, /구체성 원칙/);
  assert.match(prompt.system, /복사해 쓸 수 있는 완성 문구/);
  assert.match(prompt.system, /점수, 순위/); // 기존 원칙은 그대로
});

test("질문 분류: '써줘', '뭐 올리지', '더 짧게' 같은 요청은 실행안 생성형", () => {
  assert.equal(classifyQuestion("리뷰 답글 써줘").type, "실행안 생성");
  assert.equal(classifyQuestion("새소식 뭐 올리지?").type, "실행안 생성");
  assert.equal(classifyQuestion("방금 그 문구 더 짧게").type, "실행안 생성");
  assert.equal(classifyQuestion("쿠폰을 뿌려도 될까요?").type, "판단 보조"); // 판단 질문이 우선
  assert.equal(classifyQuestion("리뷰가 왜 적은 건가요?").type, "진단 설명");
});

test("이전 대화: 최근 것만, 사장님 질문부터 시작하게 잘라서 LLM에 함께 보낸다", async () => {
  const { trimHistory, MAX_HISTORY_TURNS } = await import("./chat.ts");
  const long = Array.from({ length: 10 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: `m${i}` }));
  const t = trimHistory(long);
  assert.ok(t.length <= MAX_HISTORY_TURNS);
  assert.equal(t[0].role, "user");
  assert.equal(t.at(-1)?.content, "m9");

  let seen: { history?: unknown[]; user?: string } = {};
  const generate: Generate = async function* (prompt) {
    seen = prompt;
    yield "네";
  };
  await collect(runChat({
    question: "방금 그 문구 더 짧게", place: place(store()), competitors: [], knowledge: { chunks, guardrails }, generate,
    history: [{ role: "user", content: "새소식 문구 써줘" }, { role: "assistant", content: "이번 주 새 기구가 들어왔어요" }],
  }));
  assert.equal(seen.history?.length, 2);
  assert.match(seen.user ?? "", /방금 그 문구 더 짧게/);
});

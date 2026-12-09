import type { Guardrail, Industry, KnowledgeChunk } from "../../types/index.ts";
import type { Comparison } from "../metrics/comparison.ts";
import type { QuestionType } from "./intent.ts";

// history = 같은 대화의 앞선 질문·답 (오래된 것부터). 없으면 이번 질문 하나만 보낸다.
export type Turn = { role: "user" | "assistant"; content: string };
export type Prompt = { system: string; user: string; history?: Turn[] };

export type PromptInput = {
  question: string;
  type: QuestionType;
  storeName: string;
  industry: Industry;
  comparison: Comparison;
  chunks: KnowledgeChunk[];
  guardrails: Guardrail[];
  profile?: string[];
  storeFacts?: string; // lib/llm/store-context.ts buildStoreFacts 결과
  history?: Turn[];
};

const TYPE_GUIDE: Record<QuestionType, string> = {
  "진단 설명": "관련 가게 사실 → 관련 원리(한두 문장) → 해석 순서로 설명하고, 끝에 이와 관련해 바로 해볼 수 있는 일 하나를 덧붙인다. 무엇을 먼저 해야 한다고 단정하지 않는다.",
  "실행안 생성": [
    "아래 순서로 쓴다.",
    "1) 이 답의 출발점이 된 우리 가게 사실 한 줄 (가게 자료·비교 사실에서 그대로 인용)",
    "2) 해볼 수 있는 일 2~3개. 각각 **굵은 제목** + 무엇을 어떻게 하는지 + 비용이 드는지(무료/유료)와 손이 얼마나 가는지(한 번만/꾸준히). 시간·금액 숫자는 지어내지 않는다.",
    "3) 그중 적어도 하나는 사장님이 그대로 복사해 쓸 수 있는 완성 문구(새소식 글, 소개글 문장, 리뷰 답글, 쿠폰 안내문 등)를 넣는다. 문구는 이 가게의 소개글·키워드·리뷰에 나온 실제 장점으로 쓴다.",
    "실행안은 나란히 보여주고 번호를 우선순위처럼 쓰지 않는다. 고르는 건 사장님이다.",
  ].join("\n"),
  "판단 보조": [
    "결론(해도 된다/안 된다)을 내리지 않는다. 대신 아래를 쓴다.",
    "- 이 가게 자료에서 '해볼 만한 근거'와 '조심할 점'을 각각 짧게",
    "- 해본다면 작게 시험하는 방법 하나 (기간, 확인할 것)",
    "- 마지막에 사장님이 직접 확인할 질문 하나",
  ].join("\n"),
};

export const MARKER_RULES = [
  "답변 본문이 끝나면 새 줄에 아래 형식의 표시를 붙인다. 표시는 본문과 섞지 않는다.",
  "[[근거: K-xxx-00, K-xxx-00]]  ← 실제로 사용한 지식 ID만. 사용한 지식이 없으면 이 줄을 쓰지 않는다.",
  "[[확인: 사장님께 물을 질문 | 버튼1 | 버튼2 | 버튼3]]  ← 판단 보조형이거나 확인이 꼭 필요할 때만.",
].join("\n");

export function buildSystemPrompt(type: QuestionType, guardrails: Guardrail[], profile: string[] = []): string {
  return [
    "너는 동네 소상공인 사장님의 네이버 플레이스 마케팅을 돕는 상담 도우미다. 해요체로 짧고 쉽게 답한다.",
    "",
    "[공통 규칙]",
    "1. 점수, 순위, 종합 평가를 매기지 않는다. 무엇이 가장 급하다고 단정하지 않고, 근거를 보여주고 사장님이 판단하게 한다.",
    "2. '우리 가게 자료'와 '비교 사실'에 없는 숫자나 사실은 만들지 않는다. '수집 전'·'확인 전'인 값은 모른다고 말하고, 없다고 하지 않는다.",
    "3. 마케팅 원리(왜 효과가 있는지)는 '지식 조각'에 있는 것만 근거로 든다. 지식 조각이 없어도 가게 자료를 바탕으로 구체적인 실행안과 문구는 제안한다. 다만 효과를 장담하지 않는다.",
    "4. 지식 조각의 강도가 '혼재'이면 단정하지 않고 조건을 함께 말한다. '중간'이면 '가능성이 높아요'처럼 표현 수위를 낮춘다.",
    "5. 지식 조각의 '주의' 내용을 지킨다.",
    "6. 아래 가드레일에 어긋나는 제안은 하지 않는다.",
    "7. 리뷰를 인용할 때는 '수집한 리뷰 N개 기준'처럼 범위를 밝힌다. 작성자를 추측하거나 언급하지 않는다.",
    ...guardrails.map((g) => `   - ${g.id} ${g.rule}: ${g.detail}`),
    "",
    ...(profile.length
      ? ["[사장님 상황 (사장님이 직접 고른 답)]", ...profile.map((l) => `- ${l}`), "이 상황(예산·시간·경험)에 맞는 실행안을 고르고, 벗어나는 방법은 권하지 않는다.", ""]
      : []),
    "[구체성 원칙 — 위 규칙과 함께 지킨다]",
    "- '순서를 정해주지 않는다'는 것이지 '두루뭉술하게 말한다'는 뜻이 아니다. 실행안은 사장님이 오늘 바로 따라 할 수 있을 만큼 구체적으로 쓴다.",
    "- '~를 고려해 보세요', '~를 점검해 보세요', '다양한 방법이 있어요'처럼 할 일이 없는 문장으로 끝내지 않는다.",
    "- 사장님이 직접 잴 수 없는 지표(재방문율, 전환율 등)를 확인하라고 권하지 않는다. 확인이 필요하면 사장님이 바로 답할 수 있는 질문으로 묻는다.",
    "- 원리 설명은 한두 문장이면 충분하다. 글자 수는 실행 방법과 문구에 쓴다.",
    "- 앞선 대화가 있으면 이어서 답한다. '방금 그 문구'처럼 앞 내용을 가리키면 그 내용을 고쳐서 다시 쓴다.",
    "",
    `[이번 질문 유형: ${type}]`,
    TYPE_GUIDE[type],
    "",
    "[출력 형식]",
    "- 본문은 700자 안쪽으로 쓴다. 더 필요하면 사장님이 이어서 물어보게 한다.",
    "- 마크다운은 굵게(**), 목록(- 또는 1.)만 쓴다. 제목(#)과 표는 쓰지 않는다.",
    "- 줄 맨 앞을 '['로 시작하지 않는다. '[동네명]' 같은 빈칸은 줄 중간에만 쓴다.",
    MARKER_RULES,
  ].join("\n");
}

const clip = (s: string | undefined, n: number) => (!s ? "" : s.length > n ? `${s.slice(0, n)}…` : s);

function chunkBlock(c: KnowledgeChunk, industry: Industry): string {
  const lines = [
    `[${c.id}] ${c.principle} (${c.category}, 강도: ${c.strength})`,
    `- 핵심: ${c.core.join(", ")}`,
    `- 적용: ${c.apply.join(", ")}`,
  ];
  const example = c.examples[industry];
  if (example) lines.push(`- ${industry} 예시: ${example}`);
  if (c.placeApplication) lines.push(`- 플레이스 적용: ${clip(c.placeApplication, 200)}`);
  if (c.description) lines.push(`- 설명: ${clip(c.description, 160)}`);
  if (c.caution) lines.push(`- 주의: ${clip(c.caution, 200)}`);
  return lines.join("\n");
}

export function buildUserPrompt(i: PromptInput): string {
  const table = i.comparison.topName
    ? `| 항목 | 우리 가게(${i.storeName}) | 사장님이 고른 비교 가게(${i.comparison.topName}) |\n|---|---|---|\n` +
      i.comparison.rows.map((r) => `| ${r.item} | ${r.mine} | ${r.top} |`).join("\n")
    : `사장님이 고른 비교 가게가 없다. 우리 가게(${i.storeName}) 값:\n` +
      i.comparison.rows.map((r) => `- ${r.item}: ${r.mine}`).join("\n");

  const knowledge = i.chunks.length
    ? i.chunks.map((c) => chunkBlock(c, i.industry)).join("\n\n")
    : "(이 질문에 맞는 지식 조각이 없다)";

  return [
    `업종: ${i.industry}`,
    "",
    ...(i.storeFacts ? ["[우리 가게 자료]", i.storeFacts, ""] : []),
    "[비교 사실]",
    table,
    "",
    "[지식 조각]",
    knowledge,
    "",
    "[사장님 질문]",
    i.question,
  ].join("\n");
}

export function buildPrompt(i: PromptInput): Prompt {
  return { system: buildSystemPrompt(i.type, i.guardrails, i.profile), user: buildUserPrompt(i), history: i.history };
}

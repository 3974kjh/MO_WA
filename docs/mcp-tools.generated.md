# MCP tools reference

> **Generated file — do not edit by hand.**
>
> Regenerate: `pnpm docs:mcp-tools`
>
> Source: live zod `inputSchema` shapes registered by `registerAllMcpTools`,
> converted with `z.toJSONSchema`. Drift is gated by
> `src/lib/server/mcp/generate-mcp-tools-docs.spec.ts`.
>
> Input keys a tool does not list are **ignored**, not rejected (the schemas below
> carry no top-level `additionalProperties`, same as the live `tools/list`).

## Operator connection guide

Assembled from `src/routes/api/mcp/+server.ts`, `src/lib/server/mcp/auth.ts`,
`handler.ts`, `errors.ts`, `scopes.ts`, and `types.ts`. Do not treat this as a
separate contract — if code and this section disagree, code wins; regenerate.

### Endpoint

- Production: `POST https://mo-wa.pages.dev/api/mcp`
- Transport: MCP **Streamable HTTP**, **stateless** (new server + transport per request;
  `sessionIdGenerator: undefined`, `enableJsonResponse: true` in `handler.ts`)
- Allowed HTTP method: **POST only** (`GET` / `DELETE` → `405` with `Allow: POST`)
- Max body: `1500000` bytes (`content-length`); over → `413` `payload_too_large`
- Browser `Origin` (when present) must match `https://([a-z0-9-]+.)?mo-wa.pages.dev`; else `403` `origin_not_allowed`

### Bearer authentication

- Header: `Authorization: Bearer <key>`
- Key format (from `auth.ts`): `mowa_<prefix10 [a-z0-9]>_<secret43 base64url>`
  - prefix: 10 chars `[a-z0-9]`
  - secret: 43 chars base64url (`[A-Za-z0-9_-]`)
- Client header `x-mowa-bot-id` is **never** read; identity comes only from the authenticated key

### HTTP auth / gate responses

| Status | When | Headers / body |
| --- | --- | --- |
| `401` | POST without an `Authorization` header (`hooks.server.ts`, before the handler) | `WWW-Authenticate: Bearer realm="mo-wa-mcp"`; JSON `{ "error": "Unauthorized" }` |
| `401` | malformed key (`missing_or_malformed_key`), or invalid key (`invalid_key`) | `WWW-Authenticate: Bearer realm="mo-wa-mcp"`; JSON `{ "error": "<reason>" }` |
| `429` | DB auth `allowed=false` (rate limited) | `Retry-After: <seconds>` (from `retry_after_s`, default 60); JSON `{ "error": "rate_limited" }` |
| `500` | misconfigured pepper/mode or auth backend error | JSON `{ "error": "server_misconfigured" }` or `auth_backend_error` |
| `413` | body too large | `{ "error": "payload_too_large" }` |
| `403` | disallowed Origin | `{ "error": "origin_not_allowed" }` |

### Tool result envelopes

Success (`errors.ts` `mcpSuccess`): `content` text JSON + `structuredContent` (optional `warnings: McpRuleIssue[]`).

Error (`mcpError` / `isError: true`):

```json
{
  "isError": true,
  "structuredContent": {
    "code": "VALIDATION",
    "errors": [
      {
        "rule": "R-…",
        "field": "optional",
        "message": "…"
      }
    ]
  }
}
```

Tool error `code` values (`McpErrorCode`): `VALIDATION`, `FORBIDDEN_SCOPE`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `INTERNAL`.

Notable gate rule IDs from `errors.ts` / `tool-gate.ts` / `scopes.ts`:

- `R-PERM-04` — tool out of scope or unknown (`forbiddenScopeError` / `assertToolScope`). This is the second gate inside the audited call; a normal client never reaches it: tools outside the key's scopes are not registered for that key, so calling one returns the SDK JSON-RPC error `-32602 Tool <name> not found` with no `structuredContent` (no `FORBIDDEN_SCOPE` / R-PERM-04 envelope)
- `R-PERM-03` — identity mismatch (audit / tool-gate)
- `R-SYS-05` — internal error envelope (`internalError`)

### Scopes (summary)

- Tool → required scope: `TOOL_REQUIRED_SCOPE` in `scopes.ts` (sentinels `reports:*` / `events:*` mean any-of write scopes).
- `import:all` unlocks non-proposal tools (`importAllUnlocksTool`); proposal tools stay finance-manager propose scopes only:
  `cancel_principle_proposal`, `cancel_proposal`, `list_principle_proposals`, `propose_position_change`, `propose_principle_change`
- `import:all` also does not unlock the daily feed (`FEED_TOOLS`, scope `market:feed` only): `submit_daily_market_feed`
- Report kind → write scope (`REPORT_KIND_TO_SCOPE`):

  - `daily_brief` → `reports:daily_brief`
  - `weekly_report` → `reports:weekly_report`
  - `strategy` → `reports:strategy`
  - `equity_analysis` → `reports:equity_analysis`
  - `buy_plan` → `reports:buy_plan_draft`
  - `realestate_brief` → `reports:realestate_brief`
  - `realestate_analysis` → `reports:realestate_analysis`

- Report write scope list: `reports:daily_brief`, `reports:weekly_report`, `reports:strategy`, `reports:equity_analysis`, `reports:buy_plan_draft`, `reports:realestate_brief`, `reports:realestate_analysis`

## Tools

Registered tools: **51** (must match `ALL_MCP_TOOL_NAMES`).

### `add_journal_entry`

- **Title:** Add journal entry
- **Source:** `src/lib/server/mcp/tools/journal.ts`
- **Required scope:** `journal:write`
- **Annotations:** destructiveHint=false, idempotentHint=true

매매일지/메모를 추가한다. kind=buy|sell은 instrument(또는 ticker), price, qty, currency 필수. client_ref가 같으면 재시도로 간주해 created:false로 기존 행을 돌려준다(내용이 다르면 CONFLICT). buy/sell 기록은 포지션을 바꾸지 않는다 — 수량/평단 변경은 propose_position_change로 제안해야 한다(R-PERM-02 WARN). kind=sell이면 avg_price(매도 시점 평균 단가)도 함께 보낸다 — 없으면 R-VAL-J09 WARN이 오고(저장은 됨) 웹 실현손익·승률에서 빠진다. 선택: review_md·principle_checks(B7 복기 초안 — 봇은 초안만, broken 금지 R-PERM-19).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "entry_date": {
      "type": "string",
      "description": "YYYY-MM-DD"
    },
    "kind": {
      "type": "string",
      "enum": [
        "buy",
        "sell",
        "thought",
        "plan",
        "review"
      ]
    },
    "state": {
      "type": "string",
      "enum": [
        "pending",
        "done",
        "hold",
        "closed"
      ]
    },
    "title": {
      "type": "string",
      "description": "1–200자"
    },
    "client_ref": {
      "description": "멱등 키 (1–120자, 소유자 내 유일)",
      "type": "string"
    },
    "instrument_id": {
      "description": "instrument uuid (buy/sell 필수)",
      "type": [
        "string",
        "null"
      ]
    },
    "ticker": {
      "description": "instrument_id 대신 종목 코드로 지정 (instruments에 존재해야 함)",
      "type": "string"
    },
    "tickers": {
      "description": "다종목 연결 코드 목록 — 모두 instruments에 존재해야 함 (최대 30)",
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "tags": {
      "description": "저장되지 않음. 종목 코드가 섞여 있으면 R-VAL-J08 WARN만 반환",
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "price": {
      "description": "체결가/관측 종가 (>0, currency 필요)",
      "type": [
        "number",
        "null"
      ]
    },
    "qty": {
      "description": "수량 (>0)",
      "type": [
        "number",
        "null"
      ]
    },
    "avg_price": {
      "description": "매도(sell)면 매도 시점 평균 단가 권장(>0) — 없으면 R-VAL-J09 WARN(저장은 됨, 웹 실현손익·승률에서 빠짐)",
      "type": [
        "number",
        "null"
      ]
    },
    "breakeven": {
      "type": [
        "number",
        "null"
      ]
    },
    "currency": {
      "anyOf": [
        {
          "type": "string",
          "enum": [
            "KRW",
            "USD"
          ]
        },
        {
          "type": "null"
        }
      ]
    },
    "source_url": {
      "type": [
        "string",
        "null"
      ]
    },
    "memo_md": {
      "type": [
        "string",
        "null"
      ]
    },
    "report_id": {
      "type": [
        "string",
        "null"
      ]
    },
    "review_md": {
      "description": "B7 복기 초안(결과·배운 점, ≤4000자). 봇이 쓴 복기는 사용자가 앱에서 확정하기 전까지 '초안'이다(reviewed_at은 서버·사용자만). 사용자가 확정한 뒤에는 바꿀 수 없다(R-PERM-19)",
      "type": [
        "string",
        "null"
      ]
    },
    "principle_checks": {
      "description": "B7 원칙 체크 초안 {조항 ID: 'kept'|'na'} (값 목록 kept|broken|na 중 봇은 kept·na만) — 조항 ID는 TR-08-PLAN-FIELDS, TR-08-MARKET-VIEW, TR-09-TRANCHE-SHAPE, TR-09-TRANCHE-GATE, TR-09-NO-MERGE, TR-12-STOP-LINE, TR-12-THESIS-BREAK만(R-VAL-J11). 'broken'(어김)은 사용자만 표시할 수 있어 봇이 보내면 R-PERM-19로 거부된다. 보낸 객체가 기존 값을 통째로 바꾼다(null = 비움)",
      "anyOf": [
        {
          "type": "object",
          "additionalProperties": {
            "type": "string",
            "enum": [
              "kept",
              "na"
            ]
          }
        },
        {
          "type": "null"
        }
      ]
    }
  },
  "required": [
    "entry_date",
    "kind",
    "state",
    "title"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-01`, `R-PERM-02`, `R-PERM-11`, `R-PERM-19`, `R-SYS-01`

### `archive_decision`

- **Title:** Archive decision
- **Source:** `src/lib/server/mcp/tools/market.ts`
- **Required scope:** `decisions:write`

결정 대기 항목을 보관한다.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-PERM-04`, `R-SYS-01`

### `archive_event`

- **Title:** Archive event
- **Source:** `src/lib/server/mcp/tools/market.ts`
- **Required scope:** `events:*`
- **Any-of scopes:** `events:stock` | `events:macro` | `events:realestate`

일정을 보관한다(domain 스코프 필요).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string"
    }
  },
  "required": [
    "id"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-PERM-04`, `R-SYS-01`

### `archive_journal_entry`

- **Title:** Archive journal entry
- **Source:** `src/lib/server/mcp/tools/journal.ts`
- **Required scope:** `journal:write`
- **Annotations:** destructiveHint=true, idempotentHint=true

자신(봇)이 작성한 일지를 보관 처리한다. 다른 봇/사용자 소유는 R-PERM-01로 거부.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "description": "journal entry uuid"
    }
  },
  "required": [
    "id"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-01`, `R-PERM-02`, `R-PERM-11`, `R-PERM-19`, `R-SYS-01`

### `archive_report`

- **Title:** Archive report
- **Source:** `src/lib/server/mcp/tools/reports.ts`
- **Required scope:** `reports:*`
- **Any-of scopes:** `reports:daily_brief` | `reports:weekly_report` | `reports:strategy` | `reports:equity_analysis` | `reports:buy_plan_draft` | `reports:realestate_brief` | `reports:realestate_analysis`
- **Annotations:** destructiveHint=true, idempotentHint=true

자신(봇)이 작성한 리포트를 보관 처리한다. 다른 봇/사용자 소유는 CONFLICT.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "description": "report uuid"
    }
  },
  "required": [
    "id"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-FMT-02`, `R-FMT-14`, `R-PERM-16`, `R-SYS-01`

### `cancel_principle_proposal`

- **Title:** Cancel own principle proposal
- **Source:** `src/lib/server/mcp/tools/principles.ts`
- **Required scope:** `principles:propose`
- **Annotations:** destructiveHint=false, idempotentHint=true

내가 올린 pending/on_hold 원칙 제안을 취소한다(proposal_id 또는 display_id R-xxxx). 타 봇·사용자 제안은 취소 불가(R-VAL-P14).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "proposal_id": {
      "type": "string"
    },
    "display_id": {
      "description": "서버 표시 ID (예: R-0001)",
      "type": "string"
    }
  }
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-04`, `R-PERM-05`, `R-PERM-13`, `R-PERM-15`

### `cancel_proposal`

- **Title:** Cancel own position proposal
- **Source:** `src/lib/server/mcp/tools/portfolio.ts`
- **Required scope:** `positions:propose`
- **Annotations:** destructiveHint=false, idempotentHint=true

내가 올린 pending/on_hold 보유 제안을 취소한다(proposal_id 또는 display_id P-xxxx).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "proposal_id": {
      "type": "string"
    },
    "display_id": {
      "description": "서버 표시 ID (예: P-0412)",
      "type": "string"
    }
  }
}
```

#### Notable rule IDs (from description + implementing module)

`R-FMT-13`, `R-PERM-05`, `R-PERM-13`, `R-PERM-17`

### `complete_re_sync`

- **Title:** Mark a category's full-list sync for a date as complete
- **Source:** `src/lib/server/mcp/tools/realestate.ts`
- **Required scope:** `realestate:write`
- **Annotations:** idempotentHint=true, destructiveHint=false

그날 전체 목록을 다 보냈다고 표시한다(category = complexes | subscriptions). expected_count = 그날 전체 목록 개수 — 서버가 last_seen_date=as_of 로 센 개수와 같을 때만 완료로 기록한다(다르면 아무것도 표시하지 않고 오류). 완료일보다 이전에 마지막으로 찾은 항목이 화면에서 '없어진 매물'(회색·취소선·맨 아래)이 된다. 새 목록이 직전 목록의 50% 미만이면 confirm_shrink=true 없이는 거부(수집 실패 방지). 같은 날 다시 호출해도 같은 결과. dry_run 필수. deal_type = jeonse 면 전세 관심 단지 목록의 완료로 따로 기록한다(category=complexes 에서만). 보내지 않으면 매매. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다(지우지 않고 날짜로 '없어짐'을 판별). 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "category": {
      "type": "string",
      "enum": [
        "complexes",
        "subscriptions"
      ]
    },
    "as_of": {
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "expected_count": {
      "type": "integer",
      "minimum": 1,
      "maximum": 5000
    },
    "confirm_shrink": {
      "type": "boolean"
    },
    "deal_type": {
      "type": "string",
      "enum": [
        "sale",
        "jeonse"
      ]
    },
    "dry_run": {
      "type": "boolean"
    }
  },
  "required": [
    "category",
    "as_of",
    "expected_count",
    "dry_run"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-01`, `R-PERM-03`, `R-RE-00`, `R-RE-01`, `R-RE-02`, `R-RE-03`, `R-RE-04`

### `create_planned_position`

- **Title:** Create planned position
- **Source:** `src/lib/server/mcp/tools/portfolio.ts`
- **Required scope:** `positions:annotate`
- **Annotations:** destructiveHint=false, idempotentHint=false

관심/계획 포지션(status=planned, qty=0, avg_price=null)을 만든다. 수량·평단은 쓸 수 없다(R-VAL-P01).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "ticker": {
      "type": "string"
    },
    "instrument_id": {
      "type": "string"
    },
    "currency": {
      "type": "string",
      "description": "'KRW' | 'USD'"
    },
    "base_price": {
      "description": "기준가 (>0, null=삭제)",
      "type": [
        "number",
        "null"
      ]
    },
    "base_at": {
      "description": "기준 시각 ISO8601",
      "type": [
        "string",
        "null"
      ]
    },
    "memo": {
      "type": [
        "string",
        "null"
      ]
    },
    "trigger_price": {
      "description": "트리거 가격 (finance-manager만, watch_only=true면 null)",
      "type": [
        "number",
        "null"
      ]
    },
    "trigger_direction": {
      "description": "'below' | 'above' — 생략하면 기존 값 유지(신규는 below)",
      "type": "string"
    },
    "breakeven": {
      "type": [
        "number",
        "null"
      ]
    },
    "watch_only": {
      "description": "관찰 전용 (finance-manager만)",
      "type": "boolean"
    },
    "qty": {
      "description": "금지 — 보내면 R-VAL-P01 ERROR (propose_position_change 사용)"
    },
    "avg_price": {
      "description": "금지 — 보내면 R-VAL-P01 ERROR (propose_position_change 사용)"
    }
  },
  "required": [
    "currency"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-FMT-13`, `R-PERM-05`, `R-PERM-13`, `R-PERM-17`

### `get_dashboard_context`

- **Title:** Dashboard context
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

대시보드 요약: 최신 리포트, 승인된 보유 종목, 대기 중 제안(pending/on_hold), 열린 의사결정, 향후 14일 이벤트.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {}
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `get_goal_plans`

- **Title:** Get goal strategy plans (rules, lock state, recent checks)
- **Source:** `src/lib/server/mcp/tools/goalPlans.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

/goal에서 사용자가 저장한 목표 전략 계획을 읽는다(활성 계획, include_archived=true면 보관 계획도, 최대 20개). 계획마다 목표(target{date,kind amount|annual_return|total_return,value}), 시작 금액·월 적립·손실 한도, 종목(instruments[{holding_id,name,ticker,currency,ai_exposed}]), 적립 규칙(rules: 입력 글자 그대로 — refPrice·tiers[{drop,extra}]·extraCap·bufferTarget·buffer·maxWeight·maxAi, 빈 글자는 규칙 없음), 비용(cost_profile), 나머지 입력(form), 마지막 계산 요약(last_result), 잠금(locked_until·locked: 오늘 KST 기준), 최근 점검(recent_checks, checks_limit 0~20, 기본 5)을 돌려준다. 빈 칸을 숫자로 바꾸지 말 것. 표가 아직 없으면 available=false·plans=[](오류 아님).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "include_archived": {
      "type": "boolean"
    },
    "checks_limit": {
      "type": "integer",
      "minimum": 0,
      "maximum": 20
    }
  }
}
```

#### Notable rule IDs (from description + implementing module)

`R-GOAL-00`, `R-GOAL-01`, `R-GOAL-02`, `R-GOAL-03`, `R-GOAL-04`, `R-GOAL-05`, `R-PERM-03`

### `get_household_summary`

- **Title:** Household totals, this/next month cash flow and projection
- **Source:** `src/lib/server/mcp/tools/household.ts`
- **Required scope:** `household:read`
- **Annotations:** readOnlyHint=true

총자산·부채·순자산(최근 입력 잔액 + 포트폴리오 주식 평가금액), 이번 달(입력값 우선·없으면 예정)·다음 달(예정) 수입·지출·저축·남는 돈, 미래 예상(해마다, 가정 기반 — 실제 값이 아님). projection_years로 기간만 바꿔 볼 수 있다(저장 안 함). 금액은 원(KRW) 정수·0 이상, 월은 YYYY-MM. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다. 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "month": {
      "type": "string"
    },
    "projection_years": {
      "type": "integer",
      "minimum": 1,
      "maximum": 40
    }
  }
}
```

#### Notable rule IDs (from description + implementing module)

`R-HH-00`, `R-HH-01`, `R-HH-02`, `R-HH-03`, `R-HH-04`, `R-HH-05`, `R-PERM-03`

### `get_principle_stats`

- **Title:** Principle check stats
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

B11 원칙 조항별 지킴(kept)·어김(broken)·해당 없음(na) 수. 사용자의 확정 복기(confirmed)와 초안(draft, 확정 전)을 따로, 합계(total)도. from/to(entry_date, KST, 포함)로 기간 선택. 보관된 일지 제외. 읽기 전용·이 키 소유자 일지만. 최근 날짜부터 최대 cap(900)건을 센다 — 넘으면 truncated=true이고 oldest_counted 이전은 빠진다. oldest_counted 날짜 자체도 일부만 셌을 수 있으니, 기간을 좁힐 때는 oldest_counted의 다음 날을 from으로 한다(from=oldest_counted면 같은 곳에서 또 잘린다). 더 오래된 쪽은 to=oldest_counted(같은 from)로 다시 부른다 — 그날 전체와 그 이전을 세므로 from=그 다음 날로 다시 부른 결과와 겹치지 않아 조항별 수를 더하면 되고(처음 잘린 결과는 그날을 일부만 셌으니 더하지 않는다), 또 잘리면 같은 방법을 되풀이한다. 마이그레이션 전이면 available=false. 'broken'은 사용자가 확정·저장한 표시이며 봇은 쓸 수 없다(R-PERM-19).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "from": {
      "description": "entry_date >= from (KST 날짜, 포함). 없으면 처음부터",
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "to": {
      "description": "entry_date <= to (KST 날짜, 포함). 없으면 끝까지",
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    }
  }
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `get_re_criteria`

- **Title:** Read the real-estate buy criteria (매수 기준)
- **Source:** `src/lib/server/mcp/tools/reCriteria.ts`
- **Required scope:** `realestate:write`
- **Annotations:** readOnlyHint=true

사용자가 부동산 화면에서 정한 매수 기준(최대 가격 만원·최소 세대수·최소 거래 건수·시도/시군구·제외 시군구·평형)을 읽는다. 저장된 적이 없으면 criteria=null, is_default=true 와 defaults 를 준다. updated_at·updated_by(web 또는 bot:이름)는 set_re_criteria 의 expected_updated_at 에 쓴다. 루틴 시작 때 읽어 criteria.json 에 반영하고, 못 읽으면 파일 값을 그대로 쓴다. 읽기 전용, realestate:write 키만. deal_type=jeonse 면 전세 기준(기본: 서울, 전세 4억 이하, 세대수·평형 제한 없음)을 읽는다.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "deal_type": {
      "type": "string",
      "enum": [
        "sale",
        "jeonse"
      ]
    }
  }
}
```

#### Notable rule IDs (from description + implementing module)

`R-RE-00`, `R-RE-01`, `R-RE-05`

### `get_re_sync_status`

- **Title:** Read the latest completed sync per category
- **Source:** `src/lib/server/mcp/tools/realestate.ts`
- **Required scope:** `realestate:write`
- **Annotations:** readOnlyHint=true

카테고리(관심 단지·청약)별 가장 최근 완료일·완료 개수·보관 안 된 행 수·그날 찾은 수·지금 없어진 수를 읽는다. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다(지우지 않고 날짜로 '없어짐'을 판별). 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "deal_type": {
      "type": "string",
      "enum": [
        "sale",
        "jeonse"
      ]
    }
  }
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-01`, `R-PERM-03`, `R-RE-00`, `R-RE-01`, `R-RE-02`, `R-RE-03`, `R-RE-04`

### `get_report`

- **Title:** Get report
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

id로 리포트 1건을 조회한다. include_body=false면 본문을 제외한다.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$",
      "description": "report id (uuid)"
    },
    "include_body": {
      "default": true,
      "description": "본문(body_md) 포함 여부 (기본 true)",
      "type": "boolean"
    }
  },
  "required": [
    "id",
    "include_body"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `list_decisions`

- **Title:** List decisions
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

의사결정 목록(마감일순).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "status": {
      "type": "string",
      "enum": [
        "open",
        "decided",
        "dropped"
      ]
    },
    "include_archived": {
      "default": false,
      "description": "보관(archived)된 행 포함 여부 (기본 false)",
      "type": "boolean"
    },
    "limit": {
      "default": 50,
      "description": "최대 반환 개수 (기본 50, 최대 200)",
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "include_archived",
    "limit"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `list_events`

- **Title:** List events
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

일정/이벤트 목록(날짜 오름차순). from/to 모두 없으면 오늘(KST)부터.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "from": {
      "description": "event_date >= from (from/to 모두 없으면 오늘(KST)부터)",
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "to": {
      "description": "event_date <= to",
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "domain": {
      "type": "string",
      "enum": [
        "stock",
        "realestate",
        "macro"
      ]
    },
    "status": {
      "type": "string",
      "enum": [
        "scheduled",
        "tentative",
        "done",
        "cancelled"
      ]
    },
    "include_archived": {
      "default": false,
      "description": "보관(archived)된 행 포함 여부 (기본 false)",
      "type": "boolean"
    },
    "limit": {
      "default": 50,
      "description": "최대 반환 개수 (기본 50, 최대 200)",
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "include_archived",
    "limit"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `list_household`

- **Title:** List household accounts, cash-flow items and monthly values
- **Source:** `src/lib/server/mcp/tools/household.ts`
- **Required scope:** `household:read`
- **Annotations:** readOnlyHint=true

가계 자산·부채 계좌, 수입·고정지출·변동지출·저축 항목, 가정값, 기간 안의 월별 칸(잔액·실제 금액)을 읽는다. 기본 기간 = 지난 11달~앞으로 12달, 최대 60달. 칸이 없으면 입력하지 않은 것(0이 아님). 금액은 원(KRW) 정수·0 이상, 월은 YYYY-MM. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다. 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "from_month": {
      "type": "string"
    },
    "to_month": {
      "type": "string"
    },
    "include_archived": {
      "type": "boolean"
    }
  }
}
```

#### Notable rule IDs (from description + implementing module)

`R-HH-00`, `R-HH-01`, `R-HH-02`, `R-HH-03`, `R-HH-04`, `R-HH-05`, `R-PERM-03`

### `list_instruments`

- **Title:** List instruments
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

종목 마스터 목록. 보관된 종목은 기본 제외.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "asset_type": {
      "type": "string",
      "enum": [
        "stock",
        "etf",
        "bond",
        "cash"
      ]
    },
    "market": {
      "type": "string",
      "minLength": 1
    },
    "watchlist_only": {
      "default": false,
      "type": "boolean"
    },
    "include_archived": {
      "default": false,
      "description": "보관(archived)된 행 포함 여부 (기본 false)",
      "type": "boolean"
    },
    "limit": {
      "default": 50,
      "description": "최대 반환 개수 (기본 50, 최대 200)",
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "watchlist_only",
    "include_archived",
    "limit"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `list_journal_entries`

- **Title:** List journal entries
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

매매일지 목록(최신순). 메모 본문·복기(review_md)는 include_body=true일 때만. B7: reviewed_at(사용자 확정 시각, null=초안/없음)·principle_checks도 함께(마이그레이션 뒤).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "type": "string",
      "enum": [
        "buy",
        "sell",
        "thought",
        "plan",
        "review"
      ]
    },
    "state": {
      "type": "string",
      "enum": [
        "pending",
        "done",
        "hold",
        "closed"
      ]
    },
    "ticker": {
      "description": "tickers[] 포함 필터",
      "type": "string",
      "minLength": 1
    },
    "from": {
      "description": "entry_date >= from",
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "to": {
      "description": "entry_date <= to",
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "include_body": {
      "default": false,
      "description": "메모(memo_md)·복기(review_md) 포함 여부 (기본 false)",
      "type": "boolean"
    },
    "include_archived": {
      "default": false,
      "description": "보관(archived)된 행 포함 여부 (기본 false)",
      "type": "boolean"
    },
    "limit": {
      "default": 50,
      "description": "최대 반환 개수 (기본 50, 최대 200)",
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "include_body",
    "include_archived",
    "limit"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `list_positions`

- **Title:** List positions
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

포지션 목록(승인된 수량·평단 등). 대기 중 제안은 pending_proposals[]로만 첨부되며 포지션 값에 합쳐지지 않는다(R-PERM-13).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "status": {
      "type": "string",
      "enum": [
        "holding",
        "planned",
        "closed"
      ]
    },
    "include_archived": {
      "default": false,
      "description": "보관(archived)된 행 포함 여부 (기본 false)",
      "type": "boolean"
    },
    "limit": {
      "default": 50,
      "description": "최대 반환 개수 (기본 50, 최대 200)",
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "include_archived",
    "limit"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `list_principle_proposals`

- **Title:** List principle proposals
- **Source:** `src/lib/server/mcp/tools/principles.ts`
- **Required scope:** `principles:propose`
- **Annotations:** readOnlyHint=true, idempotentHint=true

원칙 변경 제안 목록(finance-manager + principles:propose). 기본은 pending+on_hold.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "status": {
      "default": "active",
      "description": "상태 필터. 'active'=pending+on_hold (기본), 'all'=전체",
      "type": "string",
      "enum": [
        "pending",
        "on_hold",
        "approved",
        "rejected",
        "superseded",
        "cancelled",
        "expired",
        "conflict",
        "active",
        "all"
      ]
    },
    "limit": {
      "default": 50,
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "status",
    "limit"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-04`, `R-PERM-05`, `R-PERM-13`, `R-PERM-15`

### `list_proposals`

- **Title:** List position proposals
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

포지션 변경 제안 목록. 기본은 pending+on_hold.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "status": {
      "default": "active",
      "description": "상태 필터. 'active'=pending+on_hold (기본), 'all'=전체",
      "type": "string",
      "enum": [
        "pending",
        "on_hold",
        "approved",
        "rejected",
        "superseded",
        "cancelled",
        "expired",
        "conflict",
        "active",
        "all"
      ]
    },
    "position_id": {
      "type": "string",
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$"
    },
    "limit": {
      "default": 50,
      "description": "최대 반환 개수 (기본 50, 최대 200)",
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "status",
    "limit"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `list_reports`

- **Title:** List reports
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

리포트 목록(headline·summary 포함, 본문 제외가 기본). 보관된 리포트는 기본 제외. 최신순.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "description": "report kind 필터",
      "type": "string",
      "enum": [
        "daily_brief",
        "weekly_report",
        "equity_analysis",
        "realestate_brief",
        "realestate_analysis",
        "strategy",
        "principles"
      ]
    },
    "domain": {
      "type": "string",
      "enum": [
        "macro",
        "stock",
        "realestate"
      ]
    },
    "ticker": {
      "description": "tickers[] 포함 필터",
      "type": "string",
      "minLength": 1
    },
    "from": {
      "description": "report_date >= from",
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "to": {
      "description": "report_date <= to",
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "include_body": {
      "default": false,
      "description": "본문(body_md) 포함 여부 (기본 false)",
      "type": "boolean"
    },
    "include_archived": {
      "default": false,
      "description": "보관(archived)된 행 포함 여부 (기본 false)",
      "type": "boolean"
    },
    "limit": {
      "default": 50,
      "description": "최대 반환 개수 (기본 50, 최대 200)",
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "include_body",
    "include_archived",
    "limit"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `list_return_series`

- **Title:** List monthly return series (freshness check, no levels)
- **Source:** `src/lib/server/mcp/tools/returnSeries.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

올라온 시계열의 키·기간·가져온 시각·판단 보류(오늘 KST 기준 재계산)를 읽는다. levels(값)는 돌려주지 않는다. 최대 50개, series_keys(≤20)로 좁힐 수 있다.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "series_keys": {
      "maxItems": 20,
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "include_archived": {
      "type": "boolean"
    }
  }
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-RET-00`, `R-RET-02`, `R-RET-06`

### `propose_position_change`

- **Title:** Propose position change
- **Source:** `src/lib/server/mcp/tools/portfolio.ts`
- **Required scope:** `positions:propose`
- **Annotations:** destructiveHint=false, idempotentHint=false

보유 변경(open_holding | set_qty_avg | close)을 승인 큐에 올린다. 트리거·손익분기·관찰전용은 제안 불가(update_position_reference). evidence 1건 이상 필수.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "change_type": {
      "type": "string",
      "description": "'open_holding' | 'set_qty_avg' | 'close'"
    },
    "position_id": {
      "type": "string"
    },
    "ticker": {
      "type": "string"
    },
    "instrument_id": {
      "type": "string"
    },
    "proposed_values": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {},
      "description": "open_holding: {qty, avg_price, currency?}; set_qty_avg: {qty?, avg_price?}; close: {}"
    },
    "evidence": {
      "type": "array",
      "items": {
        "type": "object",
        "propertyNames": {
          "type": "string"
        },
        "additionalProperties": {}
      },
      "description": "[{report_id?, journal_entry_id?, note?}] 최소 1건"
    },
    "reason_md": {
      "type": "string"
    },
    "calc_note": {
      "description": "한 줄 ≤200자 계산 근거 (open_holding/set_qty_avg 권장)",
      "type": "string"
    },
    "client_ref": {
      "type": "string"
    }
  },
  "required": [
    "change_type",
    "proposed_values",
    "evidence"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-FMT-13`, `R-PERM-05`, `R-PERM-13`, `R-PERM-17`

### `propose_principle_change`

- **Title:** Propose principle change
- **Source:** `src/lib/server/mcp/tools/principles.ts`
- **Required scope:** `principles:propose`
- **Annotations:** destructiveHint=false, idempotentHint=false

원칙 개정 제안을 큐에 올린다(finance-manager + principles:propose). 승인 전 principles 직접 쓰기 금지. 제안 주체는 서버가 채운다.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "principle_id": {
      "type": "string",
      "description": "대상 principles 리포트 id (현재 유효본)"
    },
    "proposed_body_md": {
      "type": "string",
      "description": "제안 본문 전체 (새 원칙 문구)"
    },
    "reason_md": {
      "type": "string",
      "description": "변경 사유"
    },
    "evidence": {
      "type": "array",
      "items": {
        "type": "object",
        "propertyNames": {
          "type": "string"
        },
        "additionalProperties": {}
      },
      "description": "근거 1건 이상 [{report_id?, journal_entry_id?, user_statement?, url?, …}]"
    },
    "clause_ref": {
      "description": "선택: 주로 바뀌는 조항 (예: '3-2 손절')",
      "type": "string"
    },
    "client_ref": {
      "type": "string"
    },
    "proposed_by_type": {
      "type": "string"
    },
    "proposed_by": {
      "type": "string"
    },
    "proposed_by_user": {
      "type": "string"
    },
    "proposed_by_bot_id": {
      "type": "string"
    },
    "proposed_by_user_id": {
      "type": "string"
    }
  },
  "required": [
    "principle_id",
    "proposed_body_md",
    "reason_md",
    "evidence"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-04`, `R-PERM-05`, `R-PERM-13`, `R-PERM-15`

### `record_goal_plan_check`

- **Title:** Record a goal plan check (daily / thesis)
- **Source:** `src/lib/server/mcp/tools/goalPlans.ts`
- **Required scope:** `goal_plans:check`
- **Annotations:** idempotentHint=true, destructiveHint=false

목표 전략 계획의 점검 결과를 1건 남긴다(scope goal_plans:check 전용). 계획 본문은 바꾸지 못한다. 입력(strict): plan_id(uuid), plan_version(get_goal_plans의 version — 다르면 CONFLICT, 다시 읽고 점검), as_of(YYYY-MM-DD, 오늘 KST 이하·366일 이내·계획 생성일(KST) 이후), kind daily|thesis|drop_compare, result(객체, 키 ≤64자, 깊이 ≤5, 저장 크기 ≤8192B), note(선택, 1~1000자), client_ref(멱등 키 [A-Za-z0-9._:-]{1,80}, 예: fm:daily:2026-12-18 — 같은 키·같은 내용 재전송은 unchanged, 다른 내용은 CONFLICT), dry_run(선택). note 비교는 글자 바이트 그대로라 유니코드 정규화(NFC/NFD)만 달라도 CONFLICT. 보관된 계획은 기록하지 않는다. 근거 없는 숫자를 result에 넣지 말 것(출처·기준일을 함께). 삭제·수정 도구는 없다. 표가 아직 없으면 INTERNAL(아무것도 쓰지 않음).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "plan_id": {
      "type": "string"
    },
    "plan_version": {
      "type": "number"
    },
    "as_of": {
      "type": "string"
    },
    "kind": {
      "type": "string"
    },
    "result": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    },
    "note": {
      "type": "string"
    },
    "client_ref": {
      "type": "string"
    },
    "dry_run": {
      "type": "boolean"
    }
  },
  "required": [
    "plan_id",
    "plan_version",
    "as_of",
    "kind",
    "result",
    "client_ref"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-GOAL-00`, `R-GOAL-01`, `R-GOAL-02`, `R-GOAL-03`, `R-GOAL-04`, `R-GOAL-05`, `R-PERM-03`

### `record_household_values`

- **Title:** Record monthly household values (sheet cells)
- **Source:** `src/lib/server/mcp/tools/household.ts`
- **Required scope:** `household:write`
- **Annotations:** idempotentHint=true, destructiveHint=false

월별 칸 여러 개를 저장(있으면 덮어씀). kind=balance: 계좌 id의 그 달 말 잔액, kind=flow: 항목 id의 그 달 실제 금액. value=null이면 칸 비우기. 한 번에 400칸까지, 같은 칸이 여러 번이면 마지막 값. dry_run 필수. 확실한 값만 보낸다(추정 금지). 금액은 원(KRW) 정수·0 이상, 월은 YYYY-MM. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다. 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "cells": {
      "minItems": 1,
      "maxItems": 400,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "kind": {
            "type": "string",
            "enum": [
              "balance",
              "flow"
            ]
          },
          "id": {
            "type": "string",
            "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
          },
          "month": {
            "type": "string"
          },
          "value": {
            "anyOf": [
              {
                "type": "integer",
                "minimum": 0,
                "maximum": 999999999999999
              },
              {
                "type": "null"
              }
            ]
          },
          "note": {
            "type": [
              "string",
              "null"
            ]
          }
        },
        "required": [
          "kind",
          "id",
          "month",
          "value"
        ],
        "additionalProperties": false
      }
    },
    "dry_run": {
      "type": "boolean"
    }
  },
  "required": [
    "cells",
    "dry_run"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-HH-00`, `R-HH-01`, `R-HH-02`, `R-HH-03`, `R-HH-04`, `R-HH-05`, `R-PERM-03`

### `record_market_indicators`

- **Title:** Record market indicators
- **Source:** `src/lib/server/mcp/tools/market.ts`
- **Required scope:** `indicators:write`

시장 지표 배치(≤500). 등록 키만, 필드 허용 목록(key·as_of ISO·value·change·change_pct·source)과 키별 기본 범위(R-VAL-I03). source 'fm:daily-feed'는 피드 전용.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "rows": {
      "type": "array",
      "items": {
        "type": "object",
        "propertyNames": {
          "type": "string"
        },
        "additionalProperties": {}
      }
    }
  },
  "required": [
    "rows"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-PERM-04`, `R-SYS-01`

### `record_portfolio_snapshot`

- **Title:** Record portfolio snapshot
- **Source:** `src/lib/server/mcp/tools/market.ts`
- **Required scope:** `portfolio:snapshot`

포트폴리오 스냅샷(weights/plan_distances = G-9 zod).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "as_of": {
      "type": "string"
    },
    "total_value": {
      "type": [
        "number",
        "null"
      ]
    },
    "currency": {
      "type": "string",
      "enum": [
        "KRW",
        "USD"
      ]
    },
    "weights": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    },
    "plan_distances": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    }
  },
  "required": [
    "as_of"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-PERM-04`, `R-SYS-01`

### `record_price_snapshots`

- **Title:** Record price snapshots
- **Source:** `src/lib/server/mcp/tools/market.ts`
- **Required scope:** `prices:write`

시세 스냅샷 배치(≤500). 행 필드 허용 목록만(instrument_id UUID·as_of ISO 실제 날짜·close>0·currency KRW|USD·change_pct·volume·foreign_net_buy·inst_net_buy·source·extra ≤4KB). id·owner_id·source_bot_id·created_at·모르는 키는 거부, source 'fm:daily-feed'는 피드 전용(R-VAL-I02).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "rows": {
      "type": "array",
      "items": {
        "type": "object",
        "propertyNames": {
          "type": "string"
        },
        "additionalProperties": {}
      }
    }
  },
  "required": [
    "rows"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-PERM-04`, `R-SYS-01`

### `search`

- **Title:** Search reports
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

리포트 title/headline/summary 대소문자 무시 검색(모든 검색어 포함). 본문은 반환하지 않는다.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "q": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200,
      "description": "검색어 (공백 구분, 모두 포함, 대소문자 무시)"
    },
    "kind": {
      "type": "string",
      "enum": [
        "daily_brief",
        "weekly_report",
        "equity_analysis",
        "realestate_brief",
        "realestate_analysis",
        "strategy",
        "principles"
      ]
    },
    "include_archived": {
      "default": false,
      "description": "보관(archived)된 행 포함 여부 (기본 false)",
      "type": "boolean"
    },
    "limit": {
      "default": 50,
      "description": "최대 반환 개수 (기본 50, 최대 200)",
      "type": "integer",
      "minimum": 1,
      "maximum": 200
    }
  },
  "required": [
    "q",
    "include_archived",
    "limit"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

### `set_re_criteria`

- **Title:** Change the real-estate buy criteria (사용자가 채팅으로 요청했을 때만)
- **Source:** `src/lib/server/mcp/tools/reCriteria.ts`
- **Required scope:** `realestate:write`
- **Annotations:** idempotentHint=true, destructiveHint=false

매수 기준 전체를 바꾼다(일부만 보내지 않는다 — get_re_criteria 로 읽은 criteria 를 고쳐서 통째로). 범위: max_price_man 1000~1000000(만원 정수), min_households 1~20000, min_trades_180d 0~50, regions 1곳 이상({sido: 시도 정식 이름(서울특별시·경기도·인천광역시…), sigungu: [] = 시도 전체}), exclude_sigungu, areas(켜진 평형 1개 이상, 0 < min_m2 < max_m2 < 400). 범위 밖 값은 저장하지 않고 오류로 돌려준다(고쳐서 저장하지 않음). updated_by 는 서버가 정한다. expected_updated_at = get_re_criteria 가 준 updated_at(저장된 적 없으면 null) — 지금 저장 시각과 다르면 CONFLICT(화면에서 방금 바꿨을 수 있음, 아무것도 쓰지 않음). 같은 값이면 쓰지 않고 changed=false. 쓰기 전 감사 기록. dry_run 필수(true 면 검사만). 적용은 다음 루틴부터.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "criteria": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    },
    "expected_updated_at": {
      "type": [
        "string",
        "null"
      ]
    },
    "dry_run": {
      "type": "boolean"
    }
  },
  "required": [
    "criteria",
    "expected_updated_at",
    "dry_run"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-RE-00`, `R-RE-01`, `R-RE-05`

### `submit_daily_market_feed`

- **Title:** Submit daily market feed
- **Source:** `src/lib/server/mcp/tools/feed.ts`
- **Required scope:** `market:feed`
- **Annotations:** idempotentHint=true, destructiveHint=false

일일 시세 피드 1건(scope market:feed 전용). 한 번에 하나만 호출하고, 재시도는 이전 응답을 받은 뒤 같은 feed_id로 순차 진행한다(병렬 금지). dry_run 필수: true면 검증과 바뀔 내용만 돌려주고 쓰지 않는다. 서버 게이트(R-FEED-01~14): strict 입력·ISO 날짜, feed_date=오늘/어제(KST)·주말 거부, 시장별 기대 as_of와 휴장 달력(KRX·NYSE·SIFMA), 허용 8종목·기대 종목 중 최대 1개 결측, 급변(KRX ±30%·미국 ±50%)·등락률 교차 확인 0.3%p, 지표 범위·usdkrw 서울 15:30·전일 ±25원, 수급 5종목(주 단위, 기존 가격 행의 수급 칸만), 정정은 직전 거래일·feed_date당 1회, source=fm:daily-feed 고정, 삭제 없음. 직전 종가가 없는 종목·지난 feed_date 재전송(다른 feed_id)은 거부(정정은 corrections로 1회). 같은 feed_id는 지표 포함 값 변경 불가. 감사 기록(쓰기 전 이전 값 포함)을 못 남기면 쓰지 않고 오류. 거부가 하나라도 있으면 아무것도 쓰지 않는다(live는 VALIDATION). 소유자는 키에서만 정한다(R-PERM-03). 선택 칸(안 보내도 동작): prices·indicators·corrections 항목의 quality(primary 기본 | fallback=다른 출처의 실제 값 | estimated=추정·전날 값 반복)와 src(출처 이름, 영문·숫자·_.:- 최대 32자), 피드 전체 notes(한 줄 문장 ≤5개, 각 ≤120자; 제어·서식·줄바꿈 문자와 한글 채움 문자, 공백만 있는 문장은 입력 검증 오류(-32602)로 거부. 이모지 ZWJ 조합·태그 깃발은 허용). estimated 보유 종목 가격, 또는 달러 보유가 있을 때 estimated usdkrw(원화 환산에 쓰임)가 있으면 그날 자산 기록을 건너뛴다(snapshot.reason=estimated_price). 다른 지표의 estimated는 자산 기록과 무관. 값이 같아도 표시가 바뀌면 그 가격 행을 다시 쓴다(추정값이 실제 값으로 확인되면 표시 없이 다시 보내면 됨). 홈 현황판은 이 표시를 읽어 "대체값"·"추정값"으로 보여 준다(R-FEED-36 감사 요약). 응답 quality에 표시된 항목과 notes가 돌아온다. 알림(B4): 성공한 피드 뒤 감시가 3% 이내·감시가 도달(보유·계획 종목, 관찰만 제외)과 공식 목표가 도달(보유 종목)을 계산해 응답 alerts[](text는 그대로 전달 가능한 한 줄)와 alerts_meta(today_count·skipped·push)로 돌려준다. 같은 알림은 하루 한 번(조건에 새로 들어올 때만), estimated 가격으로는 알리지 않고 skipped에 남기며, fallback 가격 알림에는 "대체값 기준"이 붙는다. dry_run은 미리 보기만(상태 저장·푸시 없음). 폰 푸시는 응답 뒤에 나가고 실패해도 피드는 성공.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "feed_date": {
      "type": "string",
      "maxLength": 10
    },
    "feed_id": {
      "type": "string",
      "maxLength": 16,
      "pattern": "^fm-\\d{8}-[1-9]$"
    },
    "dry_run": {
      "type": "boolean"
    },
    "prices": {
      "maxItems": 20,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "ticker": {
            "type": "string",
            "minLength": 1,
            "maxLength": 12,
            "pattern": "^[A-Z0-9]{1,12}$"
          },
          "as_of": {
            "type": "string",
            "maxLength": 10
          },
          "close": {
            "type": "number",
            "exclusiveMinimum": 0,
            "maximum": 1000000000
          },
          "change_pct": {
            "type": "number",
            "minimum": -35,
            "maximum": 35
          },
          "quality": {
            "type": "string",
            "enum": [
              "primary",
              "fallback",
              "estimated"
            ]
          },
          "src": {
            "type": "string",
            "minLength": 1,
            "maxLength": 32,
            "pattern": "^[A-Za-z0-9_.:-]+$"
          }
        },
        "required": [
          "ticker",
          "as_of",
          "close",
          "change_pct"
        ],
        "additionalProperties": false
      }
    },
    "indicators": {
      "maxItems": 10,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "key": {
            "type": "string",
            "enum": [
              "kospi",
              "kosdaq",
              "usdkrw",
              "ust10y",
              "vix"
            ]
          },
          "as_of": {
            "type": "string",
            "maxLength": 10
          },
          "value": {
            "type": "number",
            "minimum": -1000000,
            "maximum": 1000000
          },
          "change_pct": {
            "type": "number",
            "minimum": -35,
            "maximum": 35
          },
          "basis": {
            "type": "string",
            "const": "seoul_1530"
          },
          "quality": {
            "type": "string",
            "enum": [
              "primary",
              "fallback",
              "estimated"
            ]
          },
          "src": {
            "type": "string",
            "minLength": 1,
            "maxLength": 32,
            "pattern": "^[A-Za-z0-9_.:-]+$"
          }
        },
        "required": [
          "key",
          "as_of",
          "value"
        ],
        "additionalProperties": false
      }
    },
    "flows": {
      "maxItems": 20,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "ticker": {
            "type": "string",
            "minLength": 1,
            "maxLength": 12,
            "pattern": "^[A-Z0-9]{1,12}$"
          },
          "base_date": {
            "type": "string",
            "maxLength": 10
          },
          "foreign_shares": {
            "type": "integer",
            "minimum": -1000000000,
            "maximum": 1000000000
          },
          "inst_shares": {
            "type": "integer",
            "minimum": -1000000000,
            "maximum": 1000000000
          },
          "status": {
            "type": "string",
            "enum": [
              "confirmed",
              "provisional"
            ]
          },
          "src": {
            "type": "string",
            "minLength": 1,
            "maxLength": 32,
            "pattern": "^[A-Za-z0-9_.:-]+$"
          }
        },
        "required": [
          "ticker",
          "base_date",
          "foreign_shares",
          "inst_shares",
          "status",
          "src"
        ],
        "additionalProperties": false
      }
    },
    "corrections": {
      "maxItems": 20,
      "type": "array",
      "items": {
        "anyOf": [
          {
            "type": "object",
            "properties": {
              "ticker": {
                "type": "string",
                "minLength": 1,
                "maxLength": 12,
                "pattern": "^[A-Z0-9]{1,12}$"
              },
              "as_of": {
                "type": "string",
                "maxLength": 10
              },
              "close": {
                "type": "number",
                "exclusiveMinimum": 0,
                "maximum": 1000000000
              },
              "change_pct": {
                "type": "number",
                "minimum": -35,
                "maximum": 35
              },
              "quality": {
                "type": "string",
                "enum": [
                  "primary",
                  "fallback",
                  "estimated"
                ]
              },
              "src": {
                "type": "string",
                "minLength": 1,
                "maxLength": 32,
                "pattern": "^[A-Za-z0-9_.:-]+$"
              }
            },
            "required": [
              "ticker",
              "as_of",
              "close",
              "change_pct"
            ],
            "additionalProperties": false
          },
          {
            "type": "object",
            "properties": {
              "key": {
                "type": "string",
                "enum": [
                  "kospi",
                  "kosdaq",
                  "usdkrw",
                  "ust10y",
                  "vix"
                ]
              },
              "as_of": {
                "type": "string",
                "maxLength": 10
              },
              "value": {
                "type": "number",
                "minimum": -1000000,
                "maximum": 1000000
              },
              "change_pct": {
                "type": "number",
                "minimum": -35,
                "maximum": 35
              },
              "basis": {
                "type": "string",
                "const": "seoul_1530"
              },
              "quality": {
                "type": "string",
                "enum": [
                  "primary",
                  "fallback",
                  "estimated"
                ]
              },
              "src": {
                "type": "string",
                "minLength": 1,
                "maxLength": 32,
                "pattern": "^[A-Za-z0-9_.:-]+$"
              }
            },
            "required": [
              "key",
              "as_of",
              "value"
            ],
            "additionalProperties": false
          }
        ]
      }
    },
    "notes": {
      "maxItems": 5,
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 120
      }
    }
  },
  "required": [
    "feed_date",
    "feed_id",
    "dry_run"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-FEED-01`, `R-FEED-02`, `R-FEED-03`, `R-FEED-04`, `R-FEED-05`, `R-FEED-06`, `R-FEED-07`, `R-FEED-08`, `R-FEED-09`, `R-FEED-10`, `R-FEED-11`, `R-FEED-12`, `R-FEED-13`, `R-FEED-14`, `R-FEED-20`, `R-FEED-21`, `R-FEED-22`, `R-FEED-23`, `R-FEED-24`, `R-FEED-25`, `R-FEED-26`, `R-FEED-27`, `R-FEED-30`, `R-FEED-31`, `R-FEED-32`, `R-FEED-33`, `R-FEED-34`, `R-FEED-35`, `R-FEED-36`, `R-FEED-37`, `R-PERM-03`

### `update_household_settings`

- **Title:** Update household projection assumptions
- **Source:** `src/lib/server/mcp/tools/household.ts`
- **Required scope:** `household:write`
- **Annotations:** idempotentHint=true, destructiveHint=false

미래 예상 가정값(연 %) 중 보낸 칸만 바꾼다: income_growth_pct 소득 인상률, inflation_pct 물가, invest_return_pct 주식 수익률, 종류별 이율(deposit/savings/insurance/pension/cash/real_estate/other/loan _rate_pct), surplus_save_pct 남는 돈 모으는 비율, projection_years 기간(1~40), include_stocks. dry_run 필수. 금액은 원(KRW) 정수·0 이상, 월은 YYYY-MM. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다. 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "income_growth_pct": {
      "type": "number",
      "minimum": -20,
      "maximum": 50
    },
    "inflation_pct": {
      "type": "number",
      "minimum": -10,
      "maximum": 30
    },
    "invest_return_pct": {
      "type": "number",
      "minimum": -50,
      "maximum": 50
    },
    "deposit_rate_pct": {
      "type": "number",
      "minimum": -50,
      "maximum": 100
    },
    "savings_rate_pct": {
      "type": "number",
      "minimum": -50,
      "maximum": 100
    },
    "insurance_rate_pct": {
      "type": "number",
      "minimum": -50,
      "maximum": 100
    },
    "pension_rate_pct": {
      "type": "number",
      "minimum": -50,
      "maximum": 100
    },
    "cash_rate_pct": {
      "type": "number",
      "minimum": -50,
      "maximum": 100
    },
    "real_estate_rate_pct": {
      "type": "number",
      "minimum": -50,
      "maximum": 100
    },
    "other_rate_pct": {
      "type": "number",
      "minimum": -50,
      "maximum": 100
    },
    "loan_rate_pct": {
      "type": "number",
      "minimum": -50,
      "maximum": 100
    },
    "surplus_save_pct": {
      "type": "number",
      "minimum": 0,
      "maximum": 100
    },
    "projection_years": {
      "type": "integer",
      "minimum": 1,
      "maximum": 40
    },
    "include_stocks": {
      "type": "boolean"
    },
    "dry_run": {
      "type": "boolean"
    }
  },
  "required": [
    "dry_run"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-HH-00`, `R-HH-01`, `R-HH-02`, `R-HH-03`, `R-HH-04`, `R-HH-05`, `R-PERM-03`

### `update_journal_entry`

- **Title:** Update journal entry
- **Source:** `src/lib/server/mcp/tools/journal.ts`
- **Required scope:** `journal:write`
- **Annotations:** destructiveHint=false, idempotentHint=true

자신(봇)이 작성한 일지를 수정한다. patch에 바꿀 필드만 담는다. 다른 봇/사용자 소유는 R-PERM-01로 거부. client_ref는 변경할 수 없다. 매도(sell) 일지에 avg_price가 없으면 R-VAL-J09 WARN(저장은 됨). B7: patch에 review_md·principle_checks(복기 초안)를 넣을 수 있다 — broken 금지, 사용자가 확정한 복기는 바꿀 수 없음(R-PERM-19).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "description": "journal entry uuid"
    },
    "patch": {
      "type": "object",
      "properties": {
        "entry_date": {
          "type": "string"
        },
        "kind": {
          "type": "string",
          "enum": [
            "buy",
            "sell",
            "thought",
            "plan",
            "review"
          ]
        },
        "state": {
          "type": "string",
          "enum": [
            "pending",
            "done",
            "hold",
            "closed"
          ]
        },
        "title": {
          "type": "string"
        },
        "instrument_id": {
          "description": "instrument uuid (buy/sell 필수)",
          "type": [
            "string",
            "null"
          ]
        },
        "ticker": {
          "description": "instrument_id 대신 종목 코드로 지정 (instruments에 존재해야 함)",
          "type": "string"
        },
        "tickers": {
          "description": "다종목 연결 코드 목록 — 모두 instruments에 존재해야 함 (최대 30)",
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "tags": {
          "description": "저장되지 않음. 종목 코드가 섞여 있으면 R-VAL-J08 WARN만 반환",
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "price": {
          "description": "체결가/관측 종가 (>0, currency 필요)",
          "type": [
            "number",
            "null"
          ]
        },
        "qty": {
          "description": "수량 (>0)",
          "type": [
            "number",
            "null"
          ]
        },
        "avg_price": {
          "description": "매도(sell)면 매도 시점 평균 단가 권장(>0) — 없으면 R-VAL-J09 WARN(저장은 됨, 웹 실현손익·승률에서 빠짐)",
          "type": [
            "number",
            "null"
          ]
        },
        "breakeven": {
          "type": [
            "number",
            "null"
          ]
        },
        "currency": {
          "anyOf": [
            {
              "type": "string",
              "enum": [
                "KRW",
                "USD"
              ]
            },
            {
              "type": "null"
            }
          ]
        },
        "source_url": {
          "type": [
            "string",
            "null"
          ]
        },
        "memo_md": {
          "type": [
            "string",
            "null"
          ]
        },
        "report_id": {
          "type": [
            "string",
            "null"
          ]
        },
        "review_md": {
          "description": "B7 복기 초안(결과·배운 점, ≤4000자). 봇이 쓴 복기는 사용자가 앱에서 확정하기 전까지 '초안'이다(reviewed_at은 서버·사용자만). 사용자가 확정한 뒤에는 바꿀 수 없다(R-PERM-19)",
          "type": [
            "string",
            "null"
          ]
        },
        "principle_checks": {
          "description": "B7 원칙 체크 초안 {조항 ID: 'kept'|'na'} (값 목록 kept|broken|na 중 봇은 kept·na만) — 조항 ID는 TR-08-PLAN-FIELDS, TR-08-MARKET-VIEW, TR-09-TRANCHE-SHAPE, TR-09-TRANCHE-GATE, TR-09-NO-MERGE, TR-12-STOP-LINE, TR-12-THESIS-BREAK만(R-VAL-J11). 'broken'(어김)은 사용자만 표시할 수 있어 봇이 보내면 R-PERM-19로 거부된다. 보낸 객체가 기존 값을 통째로 바꾼다(null = 비움)",
          "anyOf": [
            {
              "type": "object",
              "additionalProperties": {
                "type": "string",
                "enum": [
                  "kept",
                  "na"
                ]
              }
            },
            {
              "type": "null"
            }
          ]
        }
      },
      "additionalProperties": false
    }
  },
  "required": [
    "id",
    "patch"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-01`, `R-PERM-02`, `R-PERM-11`, `R-PERM-19`, `R-SYS-01`

### `update_position_reference`

- **Title:** Update position reference fields
- **Source:** `src/lib/server/mcp/tools/portfolio.ts`
- **Required scope:** `positions:annotate`
- **Annotations:** destructiveHint=false, idempotentHint=true

포지션의 기준가·기준시각·메모·트리거·손익분기·관찰전용을 직접 갱신한다. qty/avg_price는 쓸 수 없다(R-VAL-P01).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "position_id": {
      "type": "string"
    },
    "base_price": {
      "description": "기준가 (>0, null=삭제)",
      "type": [
        "number",
        "null"
      ]
    },
    "base_at": {
      "description": "기준 시각 ISO8601",
      "type": [
        "string",
        "null"
      ]
    },
    "memo": {
      "type": [
        "string",
        "null"
      ]
    },
    "trigger_price": {
      "description": "트리거 가격 (finance-manager만, watch_only=true면 null)",
      "type": [
        "number",
        "null"
      ]
    },
    "trigger_direction": {
      "description": "'below' | 'above' — 생략하면 기존 값 유지(신규는 below)",
      "type": "string"
    },
    "breakeven": {
      "type": [
        "number",
        "null"
      ]
    },
    "watch_only": {
      "description": "관찰 전용 (finance-manager만)",
      "type": "boolean"
    },
    "qty": {
      "description": "금지 — 보내면 R-VAL-P01 ERROR (propose_position_change 사용)"
    },
    "avg_price": {
      "description": "금지 — 보내면 R-VAL-P01 ERROR (propose_position_change 사용)"
    }
  },
  "required": [
    "position_id"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-FMT-13`, `R-PERM-05`, `R-PERM-13`, `R-PERM-17`

### `upsert_decision`

- **Title:** Upsert decision
- **Source:** `src/lib/server/mcp/tools/market.ts`
- **Required scope:** `decisions:write`

결정 대기 항목을 추가한다(client_ref 멱등).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "title": {
      "type": "string"
    },
    "context_md": {
      "type": "string"
    },
    "options": {},
    "status": {
      "type": "string",
      "enum": [
        "open",
        "decided",
        "dropped"
      ]
    },
    "due_date": {
      "type": "string"
    },
    "instrument_id": {
      "type": "string"
    },
    "report_id": {
      "type": "string"
    },
    "client_ref": {
      "type": "string"
    }
  },
  "required": [
    "title"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-PERM-04`, `R-SYS-01`

### `upsert_event`

- **Title:** Upsert event
- **Source:** `src/lib/server/mcp/tools/market.ts`
- **Required scope:** `events:*`
- **Any-of scopes:** `events:stock` | `events:macro` | `events:realestate`

일정을 추가한다. domain은 events:* 스코프와 일치해야 한다.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "event_date": {
      "type": "string"
    },
    "title": {
      "type": "string"
    },
    "domain": {
      "type": "string",
      "enum": [
        "stock",
        "macro",
        "realestate"
      ]
    },
    "kind": {
      "type": "string"
    },
    "event_time": {
      "type": "string"
    },
    "status": {
      "type": "string",
      "enum": [
        "scheduled",
        "tentative",
        "done",
        "cancelled"
      ]
    },
    "link": {
      "type": "string"
    },
    "instrument_id": {
      "type": "string"
    },
    "client_ref": {
      "type": "string"
    },
    "meta": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    }
  },
  "required": [
    "event_date",
    "title",
    "domain",
    "kind"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-PERM-04`, `R-SYS-01`

### `upsert_household_account`

- **Title:** Create or replace a household asset/liability account
- **Source:** `src/lib/server/mcp/tools/household.ts`
- **Required scope:** `household:write`
- **Annotations:** idempotentHint=false, destructiveHint=false

자산·부채 계좌 1개. id 없으면 새로 만들고, id가 있으면 그 계좌의 칸을 이 값으로 바꾼다(빠진 선택 칸은 비운다). kind: deposit 예금·savings 적금·insurance 보험(해지환급금)·pension 연금·cash 현금·real_estate 부동산·other 기타·loan 대출(부채). dry_run 필수. 계좌는 100개까지. 금액은 원(KRW) 정수·0 이상, 월은 YYYY-MM. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다. 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$"
    },
    "dry_run": {
      "type": "boolean"
    },
    "kind": {
      "type": "string",
      "enum": [
        "deposit",
        "savings",
        "insurance",
        "pension",
        "cash",
        "real_estate",
        "other",
        "loan"
      ]
    },
    "name": {
      "type": "string"
    },
    "institution": {
      "type": [
        "string",
        "null"
      ]
    },
    "annual_rate_pct": {
      "default": null,
      "anyOf": [
        {
          "type": "number",
          "minimum": -50,
          "maximum": 100
        },
        {
          "type": "null"
        }
      ]
    },
    "maturity_month": {
      "default": null,
      "type": [
        "string",
        "null"
      ]
    },
    "memo": {
      "type": [
        "string",
        "null"
      ]
    },
    "sort_order": {
      "default": 0,
      "type": "integer",
      "minimum": 0,
      "maximum": 9999
    }
  },
  "required": [
    "dry_run",
    "kind",
    "name",
    "annual_rate_pct",
    "maturity_month",
    "sort_order"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-HH-00`, `R-HH-01`, `R-HH-02`, `R-HH-03`, `R-HH-04`, `R-HH-05`, `R-PERM-03`

### `upsert_household_flow`

- **Title:** Create or replace a household cash-flow item
- **Source:** `src/lib/server/mcp/tools/household.ts`
- **Required scope:** `household:write`
- **Annotations:** idempotentHint=false, destructiveHint=false

수입·지출·저축 항목 1개(예정 금액·주기·기간). direction: income 수입·fixed 고정지출·variable 변동지출·saving 저축·투자. cycle: monthly 매달·yearly 매년(start_month의 달)·once 한 번(start_month). account_id(선택): 저축은 넣는 계좌, 고정지출은 갚는 대출. id가 있으면 바꾸기(빠진 선택 칸은 기본값). dry_run 필수. 항목은 200개까지. 금액은 원(KRW) 정수·0 이상, 월은 YYYY-MM. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다. 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "format": "uuid",
      "pattern": "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$"
    },
    "dry_run": {
      "type": "boolean"
    },
    "direction": {
      "type": "string",
      "enum": [
        "income",
        "fixed",
        "variable",
        "saving"
      ]
    },
    "category": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "amount": {
      "type": "integer",
      "minimum": 0,
      "maximum": 999999999999999
    },
    "cycle": {
      "default": "monthly",
      "type": "string",
      "enum": [
        "monthly",
        "yearly",
        "once"
      ]
    },
    "start_month": {
      "type": "string"
    },
    "end_month": {
      "default": null,
      "type": [
        "string",
        "null"
      ]
    },
    "account_id": {
      "default": null,
      "anyOf": [
        {
          "type": "string",
          "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
        },
        {
          "type": "null"
        }
      ]
    },
    "grows": {
      "default": true,
      "type": "boolean"
    },
    "memo": {
      "type": [
        "string",
        "null"
      ]
    },
    "sort_order": {
      "default": 0,
      "type": "integer",
      "minimum": 0,
      "maximum": 9999
    }
  },
  "required": [
    "dry_run",
    "direction",
    "category",
    "name",
    "amount",
    "cycle",
    "start_month",
    "end_month",
    "account_id",
    "grows",
    "sort_order"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-HH-00`, `R-HH-01`, `R-HH-02`, `R-HH-03`, `R-HH-04`, `R-HH-05`, `R-PERM-03`

### `upsert_instrument`

- **Title:** Upsert instrument
- **Source:** `src/lib/server/mcp/tools/market.ts`
- **Required scope:** `instruments:write`
- **Any-of scopes:** `instruments:write` | `instruments:enrich`
- **Annotations:** idempotentHint=true

종목을 추가·갱신한다. instruments:write는 전체 필드, enrich는 name/sector·신규 추가만. KRX는 6자리 숫자. 별칭 입력은 거부하고 후보를 돌려준다(R-VAL-C05).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "ticker": {
      "type": "string"
    },
    "name": {
      "type": "string"
    },
    "market": {
      "type": "string"
    },
    "asset_type": {
      "type": "string",
      "enum": [
        "stock",
        "etf",
        "bond",
        "cash"
      ]
    },
    "sector": {
      "type": [
        "string",
        "null"
      ]
    },
    "is_watchlist": {
      "type": "boolean"
    },
    "aliases": {
      "type": "array",
      "items": {
        "type": "string"
      }
    }
  },
  "required": [
    "ticker"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-PERM-04`, `R-SYS-01`

### `upsert_re_complexes`

- **Title:** Upsert watch complexes found on a date (daily full-list sync)
- **Source:** `src/lib/server/mcp/tools/realestate.ts`
- **Required scope:** `realestate:write`
- **Annotations:** idempotentHint=true, destructiveHint=false

관심 단지(지도·관심 단지 탭) 항목을 만들거나 덮어쓴다. as_of = 그날(KST, 오늘~14일 전). 한 번에 최대 50개 — 그날 찾은 전체 목록을 나눠서 보내고, 다 보낸 뒤 complete_re_sync(category=complexes)로 완료를 표시한다. 키 = external_source(기본 zigbang)+external_id. 보낸 항목은 last_seen_date=as_of. 보내지 않은 선택 열은 그대로, meta를 보내면 meta 전체가 바뀐다(i7_roles 등 포함해서 보낼 것). med_price·ask_min·ask_max(만원 정수)를 주면 그날 가격 스냅샷도 같이 기록한다. total_score 를 주면 그날 스냅샷 score 에도 기록한다(점수 추이, 가격 없이도). scores = 9항목 점수 {transit,job,infra,school,dev,complex,price,opinion,liq} 각 0–100, 9개 모두 필요, 보내면 scores 전체 교체. rationale = 점수 근거 v1 JSON(≤20,000바이트, as_of = 호출 as_of, 같은 항목에 scores 필수, items 9개 = scores 와 같은 점수, weights 합 100, 한 항목 안 링크 URL 중복 금지, 글에 NUL(\u0000) 금지) — meta 와 별개라 i7_roles 는 그대로, 보내면 rationale 전체 교체, 총점 검산 차이는 warnings 로만 알림. 보관된 단지·이 키가 만들지 않은 기존 행은 거부(CONFLICT). dry_run 필수. deal_type = sale(기본, 매매) | jeonse(전세) — 호출 단위, 한 호출에는 한 거래유형만. 보내지 않으면 매매. 같은 단지를 매매·전세로 각각 올릴 수 있다. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다(지우지 않고 날짜로 '없어짐'을 판별). 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "as_of": {
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "items": {
      "minItems": 1,
      "maxItems": 50,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "external_id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 40
          },
          "external_source": {
            "type": "string",
            "enum": [
              "zigbang",
              "naver",
              "kb",
              "reb",
              "molit",
              "internal"
            ]
          },
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 120
          },
          "sido": {
            "type": "string",
            "minLength": 1,
            "maxLength": 20
          },
          "sigungu": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 30
              },
              {
                "type": "null"
              }
            ]
          },
          "dong": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 30
              },
              {
                "type": "null"
              }
            ]
          },
          "address": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 200
              },
              {
                "type": "null"
              }
            ]
          },
          "lat": {
            "anyOf": [
              {
                "type": "number",
                "minimum": 33,
                "maximum": 39
              },
              {
                "type": "null"
              }
            ]
          },
          "lng": {
            "anyOf": [
              {
                "type": "number",
                "minimum": 124,
                "maximum": 132
              },
              {
                "type": "null"
              }
            ]
          },
          "households": {
            "anyOf": [
              {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 100000
              },
              {
                "type": "null"
              }
            ]
          },
          "built_year": {
            "anyOf": [
              {
                "type": "integer",
                "minimum": 1900,
                "maximum": 2100
              },
              {
                "type": "null"
              }
            ]
          },
          "builder": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 80
              },
              {
                "type": "null"
              }
            ]
          },
          "main_type": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 40
              },
              {
                "type": "null"
              }
            ]
          },
          "total_score": {
            "anyOf": [
              {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              {
                "type": "null"
              }
            ]
          },
          "rating": {
            "anyOf": [
              {
                "type": "number",
                "minimum": 1,
                "maximum": 5
              },
              {
                "type": "null"
              }
            ]
          },
          "scoring_version": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 300
              },
              {
                "type": "null"
              }
            ]
          },
          "is_target": {
            "type": "boolean"
          },
          "meta": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          },
          "scores": {
            "type": "object",
            "properties": {
              "transit": {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              "job": {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              "infra": {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              "school": {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              "dev": {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              "complex": {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              "price": {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              "opinion": {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              },
              "liq": {
                "type": "number",
                "minimum": 0,
                "maximum": 100
              }
            },
            "required": [
              "transit",
              "job",
              "infra",
              "school",
              "dev",
              "complex",
              "price",
              "opinion",
              "liq"
            ],
            "additionalProperties": false
          },
          "rationale": {
            "type": "object",
            "properties": {
              "v": {
                "type": "number",
                "const": 1
              },
              "as_of": {
                "type": "string",
                "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
              },
              "weights": {
                "type": "object",
                "properties": {
                  "transit": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "job": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "infra": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "school": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "dev": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "complex": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "price": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "opinion": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "liq": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 100
                  }
                },
                "required": [
                  "transit",
                  "job",
                  "infra",
                  "school",
                  "dev",
                  "complex",
                  "price",
                  "opinion",
                  "liq"
                ],
                "additionalProperties": false
              },
              "total": {
                "type": "object",
                "properties": {
                  "score": {
                    "type": "number",
                    "minimum": 0,
                    "maximum": 100
                  },
                  "delta": {
                    "anyOf": [
                      {
                        "type": "number",
                        "minimum": -100,
                        "maximum": 100
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "rank": {
                    "anyOf": [
                      {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 500
                      },
                      {
                        "type": "null"
                      }
                    ]
                  },
                  "stars": {
                    "anyOf": [
                      {
                        "type": "number",
                        "minimum": 1,
                        "maximum": 5
                      },
                      {
                        "type": "null"
                      }
                    ]
                  }
                },
                "required": [
                  "score"
                ],
                "additionalProperties": false
              },
              "items": {
                "minItems": 9,
                "maxItems": 9,
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "key": {
                      "type": "string",
                      "enum": [
                        "transit",
                        "job",
                        "infra",
                        "school",
                        "dev",
                        "complex",
                        "price",
                        "opinion",
                        "liq"
                      ]
                    },
                    "score": {
                      "type": "number",
                      "minimum": 0,
                      "maximum": 100
                    },
                    "weight": {
                      "type": "integer",
                      "minimum": 0,
                      "maximum": 100
                    },
                    "kind": {
                      "type": "string",
                      "enum": [
                        "data",
                        "judged",
                        "mixed"
                      ]
                    },
                    "value": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 160
                    },
                    "method": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 300
                    },
                    "text": {
                      "type": "string",
                      "minLength": 1,
                      "maxLength": 400
                    },
                    "links": {
                      "maxItems": 5,
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "label": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 60
                          },
                          "url": {
                            "type": "string",
                            "maxLength": 500
                          }
                        },
                        "required": [
                          "label",
                          "url"
                        ],
                        "additionalProperties": false
                      }
                    },
                    "delta": {
                      "anyOf": [
                        {
                          "type": "number",
                          "minimum": -100,
                          "maximum": 100
                        },
                        {
                          "type": "null"
                        }
                      ]
                    }
                  },
                  "required": [
                    "key",
                    "score",
                    "weight",
                    "kind"
                  ],
                  "additionalProperties": false
                }
              },
              "flow": {
                "maxItems": 6,
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 160
                }
              },
              "report": {
                "type": "object",
                "properties": {
                  "date": {
                    "type": "string",
                    "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
                  },
                  "slug": {
                    "type": "string",
                    "const": "score-rationale"
                  },
                  "anchor": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 80
                  }
                },
                "required": [
                  "date",
                  "slug"
                ],
                "additionalProperties": false
              },
              "prev_as_of": {
                "anyOf": [
                  {
                    "type": "string",
                    "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "notes": {
                "maxItems": 3,
                "type": "array",
                "items": {
                  "type": "string",
                  "minLength": 1,
                  "maxLength": 200
                }
              }
            },
            "required": [
              "v",
              "as_of",
              "weights",
              "total",
              "items"
            ],
            "additionalProperties": false
          },
          "med_price": {
            "anyOf": [
              {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 10000000
              },
              {
                "type": "null"
              }
            ]
          },
          "ask_min": {
            "anyOf": [
              {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 10000000
              },
              {
                "type": "null"
              }
            ]
          },
          "ask_max": {
            "anyOf": [
              {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 10000000
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "external_id",
          "name",
          "sido",
          "is_target"
        ],
        "additionalProperties": false
      }
    },
    "deal_type": {
      "type": "string",
      "enum": [
        "sale",
        "jeonse"
      ]
    },
    "dry_run": {
      "type": "boolean"
    }
  },
  "required": [
    "as_of",
    "items",
    "dry_run"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-01`, `R-PERM-03`, `R-RE-00`, `R-RE-01`, `R-RE-02`, `R-RE-03`, `R-RE-04`

### `upsert_re_market_stats`

- **Title:** Upsert real-estate market statistics (시세 동향)
- **Source:** `src/lib/server/mcp/tools/realestate.ts`
- **Required scope:** `realestate:write`
- **Annotations:** idempotentHint=true, destructiveHint=false

시세 동향 통계 행을 만들거나 덮어쓴다(최대 200행). 키 = source(reb|kb)+cadence(weekly|monthly)+as_of+region+metric(sale|jeonse|buyer_dominance). published_at(발표일) 필수. 같은 키를 다시 보내면 값만 갱신(멱등). 완료 표시는 필요 없다. dry_run 필수. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다(지우지 않고 날짜로 '없어짐'을 판별). 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "stats": {
      "minItems": 1,
      "maxItems": 200,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "source": {
            "type": "string",
            "enum": [
              "reb",
              "kb"
            ]
          },
          "cadence": {
            "type": "string",
            "enum": [
              "weekly",
              "monthly"
            ]
          },
          "as_of": {
            "type": "string",
            "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
          },
          "published_at": {
            "type": "string",
            "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
          },
          "region": {
            "type": "string",
            "minLength": 1,
            "maxLength": 40
          },
          "metric": {
            "type": "string",
            "enum": [
              "sale",
              "jeonse",
              "buyer_dominance"
            ]
          },
          "value": {
            "type": "number",
            "minimum": -1000000000,
            "maximum": 1000000000
          },
          "is_primary": {
            "type": "boolean"
          },
          "link": {
            "anyOf": [
              {
                "type": "string",
                "maxLength": 500
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "source",
          "cadence",
          "as_of",
          "published_at",
          "region",
          "metric",
          "value"
        ],
        "additionalProperties": false
      }
    },
    "dry_run": {
      "type": "boolean"
    }
  },
  "required": [
    "stats",
    "dry_run"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-01`, `R-PERM-03`, `R-RE-00`, `R-RE-01`, `R-RE-02`, `R-RE-03`, `R-RE-04`

### `upsert_re_subscriptions`

- **Title:** Upsert subscription (청약) notices found on a date (daily full-list sync)
- **Source:** `src/lib/server/mcp/tools/realestate.ts`
- **Required scope:** `realestate:write`
- **Annotations:** idempotentHint=true, destructiveHint=false

청약 공고(청약 탭) 항목을 만들거나 덮어쓴다. as_of = 그날(KST). 한 번에 최대 100개. 키 = external_id(청약홈 공고번호). 날짜는 YYYY-MM-DD, apply_start ≤ apply_end ≤ announce_date. link는 https만. 그날 전체 목록을 다 보낸 뒤 complete_re_sync(category=subscriptions). dry_run 필수. 소유자는 키에서만 정한다(R-PERM-03). 봇은 삭제·보관·복원을 못 한다(지우지 않고 날짜로 '없어짐'을 판별). 

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "as_of": {
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
    },
    "items": {
      "minItems": 1,
      "maxItems": 100,
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "external_id": {
            "type": "string",
            "minLength": 1,
            "maxLength": 60
          },
          "name": {
            "type": "string",
            "minLength": 1,
            "maxLength": 160
          },
          "sido": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 20
              },
              {
                "type": "null"
              }
            ]
          },
          "sigungu": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 30
              },
              {
                "type": "null"
              }
            ]
          },
          "households": {
            "anyOf": [
              {
                "type": "integer",
                "exclusiveMinimum": 0,
                "maximum": 100000
              },
              {
                "type": "null"
              }
            ]
          },
          "apply_start": {
            "anyOf": [
              {
                "type": "string",
                "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
              },
              {
                "type": "null"
              }
            ]
          },
          "apply_end": {
            "anyOf": [
              {
                "type": "string",
                "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
              },
              {
                "type": "null"
              }
            ]
          },
          "announce_date": {
            "anyOf": [
              {
                "type": "string",
                "pattern": "^\\d{4}-\\d{2}-\\d{2}$"
              },
              {
                "type": "null"
              }
            ]
          },
          "price_range": {
            "anyOf": [
              {
                "type": "string",
                "minLength": 1,
                "maxLength": 120
              },
              {
                "type": "null"
              }
            ]
          },
          "competition": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          },
          "link": {
            "anyOf": [
              {
                "type": "string",
                "maxLength": 500
              },
              {
                "type": "null"
              }
            ]
          },
          "meta": {
            "type": "object",
            "propertyNames": {
              "type": "string"
            },
            "additionalProperties": {}
          }
        },
        "required": [
          "external_id",
          "name"
        ],
        "additionalProperties": false
      }
    },
    "dry_run": {
      "type": "boolean"
    }
  },
  "required": [
    "as_of",
    "items",
    "dry_run"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-01`, `R-PERM-03`, `R-RE-00`, `R-RE-01`, `R-RE-02`, `R-RE-03`, `R-RE-04`

### `upsert_report`

- **Title:** Upsert report
- **Source:** `src/lib/server/mcp/tools/reports.ts`
- **Required scope:** `reports:*`
- **Any-of scopes:** `reports:daily_brief` | `reports:weekly_report` | `reports:strategy` | `reports:equity_analysis` | `reports:buy_plan_draft` | `reports:realestate_brief` | `reports:realestate_analysis`
- **Annotations:** destructiveHint=false, idempotentHint=true

리포트를 (kind, report_date, slug) 키로 작성/갱신한다. 같은 봇이 같은 키로 다시 쓰면 version+1, 다른 봇/사용자 소유 키는 CONFLICT. body_blocks/toc는 서버가 생성하므로 보내도 무시된다. 본문에 면책 문구(투자 권유 아님 등) 필수, sources 1건 이상 필수. source_ref는 최초 생성 시에만 반영된다.

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "kind": {
      "type": "string",
      "description": "daily_brief | weekly_report | equity_analysis | strategy | realestate_*"
    },
    "report_date": {
      "type": "string",
      "description": "YYYY-MM-DD (weekly_report는 일요일)"
    },
    "slug": {
      "type": "string",
      "description": "소문자·숫자·하이픈 1–80자"
    },
    "title": {
      "type": "string"
    },
    "summary": {
      "type": "string",
      "description": "1–3줄"
    },
    "body_md": {
      "type": "string",
      "description": "Markdown body (GFM). R-FMT-14 리치 블록을 쓸 수 있다: `:::flow 제목`(단계 `- 제목 | 설명`, 강조 `- ! …` 1개, 갈림길 `- ? 질문` + 하위 `- 예 → 제목 | 설명`, 노드 40·갈래 4까지(그림은 갈래 3개 이하 권장), 다음 단계로 이어지지 않고 끝나는 갈래·단계는 제목이나 설명 끝에 ` (끝)`; 상세 화면은 이 블록을 마름모 분기·갈래 라벨·합류 점이 있는 흐름도(SVG)로 그린다 — 갈래가 끝나지 않으면 다음 단계로 합류), `:::kpi`(`- 라벨: 값 · 보조`, 최대 8, 등락은 부호 `+1.39%`/`−5.21%`), `:::tranche 제목`(`- 1회차 | 10% | 조건`, 최대 10), `> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]`, 배지 `[[매수|매도|익절|손절|룰상 금지|완료|관망|보유|관찰 후보|대기|추정]]`(쓴 곳에만 붙고 자동 배지 없음), 체크리스트 `- [ ]`/`- [x]`. 블록 안에 블록을 넣을 수 없다(중첩 불가, 바깥 블록이 먼저 닫힘). 닫는 `:::`가 없는 블록, 형식이 틀리거나 상한을 넘은 항목, 모르는 블록과 Mermaid는 그림 없이 글자로 보인다(내용은 사라지지 않음). summary·headline은 평문이다(R-FMT-02/09). 상세 화면은 다음 평범한 마크다운 패턴도 도형으로 보여 준다(새 문법 아님, 글자·저장 내용은 그대로, 패턴이 아니면 평문): 모든 항목이 굵은 글자로 시작하는 번호 목록 `1. **제목**: 설명` 또는 `**① 제목**` 문단(+바로 아래 목록)이 2개 이상 이어짐 → 세로 단계 흐름(바로 앞 제목·라벨에 흐름·단계·순서·절차·과정·인과 같은 낱말이 있고 제목 40자·설명 120자 이하·링크/용어 풀이 없음·8단계까지면 화살표 번호 상자 흐름도, 그냥 나열이면 번호 카드), 한 줄의 `A → B → C`(화살표 2개 이상, 마디 60자 이하, 화살표는 굵은 글자 밖, 앞에 `라벨: ` 가능) → 흐름 마디(링크가 없으면 화면 폭에 맞춰 접히는 흐름도, 마지막 마디 강조), 모든 항목이 `- **라벨**: 설명`인 목록(하위 목록 없음) → 카드(값이 28자 이하 숫자면 지표 카드), 모든 항목이 날짜로 시작하는 목록(`- 11/24: …`, `- 2026-12-04 …`) → 타임라인, `**좋은 신호**`/`**나쁜 신호**`(장점/단점·강점/약점·호재/악재·기회/위험) 굵은 라벨 문단 + 목록 한 쌍 → 2열 비교(라벨 앞에 빈 줄 필요), `**결론**: …`·`**핵심**: …` 문단 → 요점 카드."
    },
    "sources": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "label": {
            "type": "string"
          },
          "publisher": {
            "type": "string"
          },
          "accessed_at": {
            "description": "ISO8601 (생략 시 현재 시각)",
            "type": "string"
          },
          "url": {
            "type": [
              "string",
              "null"
            ]
          },
          "is_primary": {
            "type": "boolean"
          }
        },
        "required": [
          "label",
          "publisher"
        ],
        "additionalProperties": false
      },
      "description": "근거 출처 1건 이상 (upsert 시 전체 교체)"
    },
    "subtype": {
      "description": "equity_analysis의 'buy_plan' (draft만)",
      "type": [
        "string",
        "null"
      ]
    },
    "domain": {
      "description": "macro | stock | realestate (kind별 기본값 있음)",
      "type": "string"
    },
    "headline": {
      "description": "목록용 한 줄 (≤120자, 80자 초과 시 WARN)",
      "type": [
        "string",
        "null"
      ]
    },
    "period_start": {
      "type": [
        "string",
        "null"
      ]
    },
    "period_end": {
      "type": [
        "string",
        "null"
      ]
    },
    "generated_at": {
      "type": [
        "string",
        "null"
      ]
    },
    "tags": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "tickers": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "status": {
      "description": "'draft' | 'published'",
      "type": "string"
    },
    "meta": {
      "description": "kind별 메타(JSON). subtype='buy_plan'이면 원칙 8~12절 계획서 항목을 meta에 구조화해 쓴다(Q-33, 모든 키 선택; *=8절 필수 항목, 없으면 BP-W02): horizon*, max_weight_pct*, target_return_pct*, stop_line*, tranches*, min_interval_days, theses*, thesis_break_signals*, market_view. 점검은 모두 WARN이며 저장을 막지 않고 값을 바꾸거나 채우지 않는다: BP-W01 구조화된 계획서 항목이 없음 (TR-08-PLAN-FIELDS); BP-W02 필수 항목 없음 (TR-08-PLAN-FIELDS); BP-W03 항목 형식이 맞지 않음(값은 그대로 저장) (TR-08-PLAN-FIELDS); BP-W04 회차 비중 합이 100%가 아님 (TR-09-TRANCHE-SHAPE); BP-W05 회차 예정일이 앞 회차보다 늦지 않음 (TR-09-NO-MERGE); BP-W06 집행 조건이 없는 회차 (TR-09-TRANCHE-GATE); BP-W07 손절선이 원칙 제안 기준보다 느슨함 (TR-12-STOP-LINE); BP-W08 시장관 일치 점검 없음·미점검·반대인데 근거 없음 (TR-08-MARKET-VIEW). `alignment` 키는 종목 컨텍스트(R-VAL-R15)용이므로 시장관은 `market_view.alignment`에 쓴다.",
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    },
    "source_ref": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    },
    "body_blocks": {
      "description": "무시됨 — 서버가 렌더 캐시를 생성"
    },
    "bodyBlocks": {
      "description": "무시됨 — 서버가 렌더 캐시를 생성"
    },
    "toc": {
      "description": "무시됨 — 서버가 렌더 캐시를 생성"
    }
  },
  "required": [
    "kind",
    "report_date",
    "slug",
    "title",
    "summary",
    "body_md",
    "sources"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-FMT-02`, `R-FMT-14`, `R-PERM-16`, `R-SYS-01`

### `upsert_return_series`

- **Title:** Upsert monthly return series (FDR batch → return_series)
- **Source:** `src/lib/server/mcp/tools/returnSeries.ts`
- **Required scope:** `returns:write`
- **Annotations:** idempotentHint=true, destructiveHint=false

과거 월말 수준값 시계열(목표 전략의 과거 수익률 분포용)을 올린다(scope returns:write 전용, finance-manager 박스 배치). 요청 ≤128KB, 항목 1~8개, 소유자당 시리즈 ≤200개. 항목마다 series_key 기준: 없으면 inserted, 같은 sha256·first_month·last_month면 unchanged(쓰기 없음), 다르면 전체 덮어쓰기 updated(과거 값이 바뀌면 감사 경고 R-RET-02), 다른 키가 만든 행은 rejected CONFLICT, 사용자가 보관한 행은 rejected ARCHIVED. dry_run=true면 검증·비교만 하고 쓰지 않는다. levels는 first_month~last_month 칸 수와 같아야 하고(빠진 달은 null, 보간 금지) 처음·끝 값은 있어야 한다. KRX 시리즈는 배당 미포함. sha256은 배치 정규 JSON 해시({v,series_key,basis,currency,first_month,levels}, 파이썬 json.dumps sort_keys·구분자 쉼표·콜론, 공백 없음)이고 서버가 다시 계산해 다르면 거절한다. 해시가 같아도 이름·출처(fetched_at 제외)·품질이 바뀌면 updated. 저장된 기간이 줄면 감사 경고(R-RET-02 history_truncated). 저장소가 한 항목을 거절하면 그 항목만 rejected STORAGE. 항목 모양(strict, 모르는 키 거부): {series_key 'KRX:005930'|'US:GOOGL'|'IDX:KOSPI'|'FX:USDKRW', name, asset_class stock|etf|index|fx, market, currency KRW|USD, basis total_return|price, dividends_included, first_month 'YYYY-MM', last_month 'YYYY-MM', levels (number>0|null)[2..1200], source{primary,primary_column,fallback_used,cross_check,krx_regular_close,nxt_excluded,dividends,month_end_rule,fdr_version,pandas_version,batch_version,fetched_at}, quality{flagged_months,nxt_diff_months,record_only_months,cross_check_coverage,missing_months,dropped_rows,flag_threshold_pp}, sha256}. hold는 보내지 않는다(읽는 쪽이 오늘 날짜로 계산). 삭제 도구는 없다. 소유자는 키에서만 정한다(R-PERM-03).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "items": {
      "type": "array",
      "items": {
        "type": "object",
        "propertyNames": {
          "type": "string"
        },
        "additionalProperties": {}
      },
      "description": "ReturnSeriesItem[1..8]"
    },
    "dry_run": {
      "type": "boolean"
    }
  },
  "required": [
    "items"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-RET-00`, `R-RET-02`, `R-RET-06`

### `upsert_stock_profile`

- **Title:** Upsert stock profile (latest per ticker)
- **Source:** `src/lib/server/mcp/tools/stockProfile.ts`
- **Required scope:** `stocks:profile`
- **Annotations:** idempotentHint=true, destructiveHint=false

종목 리포트 최신본 1건(scope stocks:profile 전용, 1회 1종목, 요청 ≤96KB). 종목당 1행을 덮어쓴다. dry_run 필수: true면 검증과 결과 상태(created/updated/unchanged)만 돌려주고 쓰지 않는다. strict 입력(모르는 키 거부)·평문/숫자만(HTML·태그꼴 "<x" 거부, URL은 https만)·배열 길이 상한. 같은 as_of + 같은 내용은 unchanged(no-op), 저장된 것보다 과거 as_of는 CONFLICT(R-SP-06). as_of는 오늘(KST)~10일 전, header.currency는 KRX=KRW·그 외 USD. 종목은 먼저 instruments에 있어야 한다(NOT_FOUND). 송신 창 18:40–19:30 KST, 실패 시 21:00까지 순차 재시도(병렬 금지). 소유자는 키에서만 정한다(R-PERM-03).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {
    "ticker": {
      "type": "string",
      "maxLength": 12
    },
    "as_of": {
      "type": "string",
      "maxLength": 10
    },
    "generated_at": {
      "type": "string",
      "maxLength": 40,
      "format": "date-time",
      "pattern": "^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))T(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z|([+-](?:[01]\\d|2[0-3]):[0-5]\\d)))$"
    },
    "schema_version": {
      "type": "number",
      "const": 1
    },
    "dry_run": {
      "type": "boolean"
    },
    "profile": {
      "type": "object",
      "propertyNames": {
        "type": "string"
      },
      "additionalProperties": {}
    }
  },
  "required": [
    "ticker",
    "as_of",
    "generated_at",
    "schema_version",
    "dry_run",
    "profile"
  ]
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-03`, `R-SP-00`, `R-SP-01`, `R-SP-02`, `R-SP-03`, `R-SP-04`, `R-SP-05`, `R-SP-06`, `R-SP-07`, `R-SP-08`, `R-SP-09`, `R-SP-10`

### `whoami`

- **Title:** Who am I
- **Source:** `src/lib/server/mcp/tools/read.ts`
- **Required scope:** `read`
- **Annotations:** readOnlyHint=true, idempotentHint=true

인증된 봇 이름·스코프·서버 시각을 돌려준다(연결 확인용).

#### Input JSON Schema

```json
{
  "type": "object",
  "properties": {}
}
```

#### Notable rule IDs (from description + implementing module)

`R-PERM-13`, `R-PERM-19`, `R-SYS-01`

---

_Generated for BE-14 from schemas at build/docs time._

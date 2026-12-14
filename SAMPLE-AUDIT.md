# Sample Audit (anonymized, illustrative data)

> **SAMPLE — fictional client, realistic numbers.** Any resemblance to a real stack is because these patterns are everywhere.

### Sample outline

1. Executive summary: current spend, projected spend, top 3 fixes
2. Spend map table (item / cost / usage / verdict)
3. Model lineup: task-by-task routing with per-task cost
4. Agent workflow findings: retry burn, missing verification, context bloat
5. Prioritized fix list with effort/savings
6. Risks and watch-list (price changes, quota changes)
7. Appendix: sources and pricing checked on [date]

### Sample excerpt

**Client (sample):** solo founder, B2B SaaS, support + content agents.
**Current AI spend:** $412/month. **Projected after fixes:** $187/month (−55%).

| Item | Cost/mo | Actual use | Verdict |
|---|---|---|---|
| Flagship chat subscription (team plan, 3 seats) | $90 | 1 seat active | Downgrade to 1 seat: −$60 |
| Coding assistant Pro+ | $39 | Daily, heavy | Keep |
| Image generation plan | $30 | 11 images last month | Cancel, pay-per-use: −$27 |
| API — flagship model | $196 | Support agent + summaries | Reroute (below): −$121 |
| API — embeddings | $17 | RAG, steady | Keep |
| Automation platform | $40 | 3 active workflows | Downgrade tier: −$17 |

**Finding 1 — flagship model doing bulk work.**
Your support agent sends every ticket to a flagship model ($8/$40 per 1M tokens). Ticket classification and draft replies are flash-model work ($0.15/$0.50 class). Routing: classify + draft on flash, escalate only low-confidence or angry-customer tickets to flagship (~18% of volume). Estimated API cost for this workflow: $164 → $43/month. Quality guardrail: keep your current human-review step for escalations; sample 5% of flash drafts weekly.

**Finding 2 — retry burn without a verification gate.**
Your content agent retries the full generation when output fails format checks (avg 2.3 attempts/task). Adding a cheap validator model + targeted repair prompt cuts attempts to ~1.2. Saving ≈ $38/month and ~40% latency. This is the single highest-ROI fix in the report.

**Finding 3 — context bloat.**
Every support call resends a 41k-token system prompt including 12k tokens of stale FAQ. Trimming + prompt caching: −$19/month, faster first token.

**Honest note:** your coding assistant and embeddings spend is already efficient. No change recommended; anyone who tells you otherwise is selling something.

---

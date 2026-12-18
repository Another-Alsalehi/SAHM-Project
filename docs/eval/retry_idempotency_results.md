# Idempotent retries 3 × 10 — section 4.2

- **Date:** Saturday, 5 December 2026 at 18:20:34 GST (Asia/Muscat, Gulf)
- **Commit:** `6b76bdb616178e5b5ff1caa2b38e1ee60aca60a1`
- **Database:** `sahm_test`
- **What was run:** pnpm --filter @sahm/api eval:section-42
- **Code path:** real `POST /api/reports` with the same JSON body (same `localId`) ten more times per report. Row counts are `SELECT COUNT(*) FROM sahm_reports WHERE local_id = $1` on `sahm_test`. One of the three then received 10 concurrent POSTs of that same body.

## Pass rule

Pass means **zero extra rows** after the 10 sequential retries (per report) and after the 10 concurrent retries (one report).

## Before / after counts

| hazard | local_id | rows before retries | after 10 sequential | extra sequential | after 10 concurrent | extra concurrent | sequential HTTP statuses | concurrent HTTP statuses |
|---|---|---:|---:|---:|---:|---:|---|---|
| flood | `6ec7d033-1e65-4b6d-89a8-f89ddee88402` | 1 | 1 | 0 | 1 | 0 | 200,200,200,200,200,200,200,200,200,200 | 200,200,200,200,200,200,200,200,200,200 |
| fire | `3a844129-53de-4520-9ca2-ea6879248e22` | 1 | 1 | 0 | — | — | 200,200,200,200,200,200,200,200,200,200 | — |
| medical | `29ecf7e4-0517-4be4-8418-fc8853116592` | 1 | 1 | 0 | — | — | 200,200,200,200,200,200,200,200,200,200 | — |

## Extra rows

flood: sequential extra=0, concurrent extra=0; fire: sequential extra=0, concurrent extra=n/a; medical: sequential extra=0, concurrent extra=n/a

## Failures

None.

## Raw run output

```
===== C. IDEMPOTENT RETRIES 3 x 10 + concurrent =====
date: Saturday, 5 December 2026 at 18:20:34 GST (Asia/Muscat, Gulf)
commit: 6b76bdb616178e5b5ff1caa2b38e1ee60aca60a1
database: sahm_test
endpoint: POST http://127.0.0.1:41819/api/reports

flood seed status=201 local_id=6ec7d033-1e65-4b6d-89a8-f89ddee88402 rows_before_retries=1
  RAW seed {"status":201,"elapsedMs":3,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":false}}
  retry 1/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  retry 2/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  retry 3/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  retry 4/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  retry 5/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  retry 6/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  retry 7/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  retry 8/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  retry 9/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  retry 10/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
flood after 10 sequential retries rows=1 extra=0
fire seed status=201 local_id=3a844129-53de-4520-9ca2-ea6879248e22 rows_before_retries=1
  RAW seed {"status":201,"elapsedMs":3,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":false}}
  retry 1/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
  retry 2/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
  retry 3/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
  retry 4/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
  retry 5/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
  retry 6/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
  retry 7/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
  retry 8/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
  retry 9/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
  retry 10/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"929425ac-1bc0-4175-989e-41a6d29d79bf","localId":"3a844129-53de-4520-9ca2-ea6879248e22","status":"new","receivedAt":"2026-12-05T14:20:34.759Z","duplicate":true}}
fire after 10 sequential retries rows=1 extra=0
medical seed status=201 local_id=29ecf7e4-0517-4be4-8418-fc8853116592 rows_before_retries=1
  RAW seed {"status":201,"elapsedMs":2,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":false}}
  retry 1/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
  retry 2/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
  retry 3/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
  retry 4/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
  retry 5/10 status=200 elapsed_ms=3 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
  retry 6/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
  retry 7/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
  retry 8/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
  retry 9/10 status=200 elapsed_ms=1 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
  retry 10/10 status=200 elapsed_ms=2 RAW {"status":200,"body":{"id":"7401c76e-0847-4aba-8f86-b6eb4c6ad0b4","localId":"29ecf7e4-0517-4be4-8418-fc8853116592","status":"new","receivedAt":"2026-12-05T14:20:34.778Z","duplicate":true}}
medical after 10 sequential retries rows=1 extra=0

CONCURRENT 10 retries for flood local_id=6ec7d033-1e65-4b6d-89a8-f89ddee88402
  concurrent 1/10 status=200 elapsed_ms=6 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  concurrent 2/10 status=200 elapsed_ms=18 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  concurrent 3/10 status=200 elapsed_ms=8 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  concurrent 4/10 status=200 elapsed_ms=21 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  concurrent 5/10 status=200 elapsed_ms=10 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  concurrent 6/10 status=200 elapsed_ms=22 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  concurrent 7/10 status=200 elapsed_ms=12 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  concurrent 8/10 status=200 elapsed_ms=22 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  concurrent 9/10 status=200 elapsed_ms=14 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
  concurrent 10/10 status=200 elapsed_ms=21 RAW {"status":200,"body":{"id":"608aa10e-baad-4271-8521-8fdd52be7e91","localId":"6ec7d033-1e65-4b6d-89a8-f89ddee88402","status":"new","receivedAt":"2026-12-05T14:20:34.738Z","duplicate":true}}
flood after concurrent retries rows=1 extra=0 (vs seed before=1)
EXTRA ROWS: flood: sequential extra=0, concurrent extra=0; fire: sequential extra=0, concurrent extra=n/a; medical: sequential extra=0, concurrent extra=n/a
```

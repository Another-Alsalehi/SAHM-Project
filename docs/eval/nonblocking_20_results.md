# Non-blocking 20 — section 4.2

- **Date:** Saturday, 5 December 2026 at 18:20:34 GST (Asia/Muscat, Gulf)
- **Commit:** `6b76bdb616178e5b5ff1caa2b38e1ee60aca60a1`
- **Database:** `sahm_test`
- **What was run:** pnpm --filter @sahm/api eval:section-42
- **Code path:** real `POST /api/reports` → `createReport`. SOS-only posts `description: null`. Arabic-fail posts a description and forces `analyzeArabic` to throw by making `String.prototype.normalize` throw on that exact text (the same technique as `acceptance.test.ts`); production `createReport` catches that and still saves.

## What this test does and does not exercise

- **Runs on the server:** Express intake, Zod parse, `createReport` (weather stub, `analyzeArabic` in try/catch, scoring, insert into `sahm_reports`). Success is HTTP 201/200, a stored row, a priority, and elapsed &lt; 2000 ms.
- **Not exercised:** the phone SQLite offline queue, send-on-reconnect, and retry worker. Those live in the Expo app and are not started here. Delivery in this file is a direct HTTP POST to the API.

## Pass count

**20/20**

## Results

| id | kind | HTTP status | elapsed ms | stored | priority | pass |
|---|---|---:|---:|---|---|---|
| SOS-01 | sos-only | 201 | 3 | true | medium | PASS |
| SOS-02 | sos-only | 201 | 2 | true | medium | PASS |
| SOS-03 | sos-only | 201 | 3 | true | medium | PASS |
| SOS-04 | sos-only | 201 | 4 | true | medium | PASS |
| SOS-05 | sos-only | 201 | 3 | true | medium | PASS |
| SOS-06 | sos-only | 201 | 3 | true | low | PASS |
| SOS-07 | sos-only | 201 | 4 | true | medium | PASS |
| SOS-08 | sos-only | 201 | 3 | true | medium | PASS |
| SOS-09 | sos-only | 201 | 3 | true | medium | PASS |
| SOS-10 | sos-only | 201 | 3 | true | medium | PASS |
| ARB-01 | arabic-throw | 201 | 4 | true | high | PASS |
| ARB-02 | arabic-throw | 201 | 4 | true | medium | PASS |
| ARB-03 | arabic-throw | 201 | 3 | true | high | PASS |
| ARB-04 | arabic-throw | 201 | 3 | true | medium | PASS |
| ARB-05 | arabic-throw | 201 | 4 | true | high | PASS |
| ARB-06 | arabic-throw | 201 | 3 | true | medium | PASS |
| ARB-07 | arabic-throw | 201 | 3 | true | medium | PASS |
| ARB-08 | arabic-throw | 201 | 4 | true | medium | PASS |
| ARB-09 | arabic-throw | 201 | 4 | true | medium | PASS |
| ARB-10 | arabic-throw | 201 | 3 | true | medium | PASS |

## Failures

None.

## Raw run output

```
===== B. NON-BLOCKING 20 =====
date: Saturday, 5 December 2026 at 18:20:34 GST (Asia/Muscat, Gulf)
commit: 6b76bdb616178e5b5ff1caa2b38e1ee60aca60a1
database: sahm_test
endpoint: POST http://127.0.0.1:41819/api/reports
This section exercises the SERVER intake path only.
The phone SQLite queue / send-on-reconnect worker is NOT started and is not exercised.

SOS-01 kind=sos-only status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"SOS-01","kind":"sos-only","description":null,"status":201,"elapsedMs":3,"body":{"id":"b0fd04a4-5ee0-4f40-9456-f06645456625","localId":"2515b640-b48e-474c-9f04-8c3f224bdc0e","status":"new","receivedAt":"2026-12-05T14:20:34.656Z","duplicate":false},"row":{"local_id":"2515b640-b48e-474c-9f04-8c3f224bdc0e","priority":"medium","status":"new","description":null,"score":45}}
SOS-02 kind=sos-only status=201 elapsed_ms=2 stored=true priority=medium pass=true
  RAW {"id":"SOS-02","kind":"sos-only","description":null,"status":201,"elapsedMs":2,"body":{"id":"2a831d63-34be-4455-8af7-a6e833ff6db8","localId":"00ea805f-142d-4c9b-8c56-697171a5bd21","status":"new","receivedAt":"2026-12-05T14:20:34.660Z","duplicate":false},"row":{"local_id":"00ea805f-142d-4c9b-8c56-697171a5bd21","priority":"medium","status":"new","description":null,"score":42}}
SOS-03 kind=sos-only status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"SOS-03","kind":"sos-only","description":null,"status":201,"elapsedMs":3,"body":{"id":"35f5f0a5-161d-422e-8417-02d2f9e3e45f","localId":"1cdb954e-684a-43d0-ad03-788c29bebd82","status":"new","receivedAt":"2026-12-05T14:20:34.663Z","duplicate":false},"row":{"local_id":"1cdb954e-684a-43d0-ad03-788c29bebd82","priority":"medium","status":"new","description":null,"score":50}}
SOS-04 kind=sos-only status=201 elapsed_ms=4 stored=true priority=medium pass=true
  RAW {"id":"SOS-04","kind":"sos-only","description":null,"status":201,"elapsedMs":4,"body":{"id":"6fd790b5-6cac-44e2-8d72-71d3219ee1f4","localId":"cfaea5b0-662d-4bae-b08b-f68b47dea5f8","status":"new","receivedAt":"2026-12-05T14:20:34.667Z","duplicate":false},"row":{"local_id":"cfaea5b0-662d-4bae-b08b-f68b47dea5f8","priority":"medium","status":"new","description":null,"score":48}}
SOS-05 kind=sos-only status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"SOS-05","kind":"sos-only","description":null,"status":201,"elapsedMs":3,"body":{"id":"5c0145a1-3196-4363-8228-534cf5cf7e59","localId":"ee4b2004-fb7d-4aef-8bac-9499375030fe","status":"new","receivedAt":"2026-12-05T14:20:34.671Z","duplicate":false},"row":{"local_id":"ee4b2004-fb7d-4aef-8bac-9499375030fe","priority":"medium","status":"new","description":null,"score":55}}
SOS-06 kind=sos-only status=201 elapsed_ms=3 stored=true priority=low pass=true
  RAW {"id":"SOS-06","kind":"sos-only","description":null,"status":201,"elapsedMs":3,"body":{"id":"ec3a4e9d-08c4-4bab-9d91-7161552f8279","localId":"8b2aa992-90ef-4e41-84e2-54deddfaa06e","status":"new","receivedAt":"2026-12-05T14:20:34.675Z","duplicate":false},"row":{"local_id":"8b2aa992-90ef-4e41-84e2-54deddfaa06e","priority":"low","status":"new","description":null,"score":30}}
SOS-07 kind=sos-only status=201 elapsed_ms=4 stored=true priority=medium pass=true
  RAW {"id":"SOS-07","kind":"sos-only","description":null,"status":201,"elapsedMs":4,"body":{"id":"bab5110a-fa7d-4d49-a79c-7667550be9e0","localId":"68cd522e-402c-460b-8d68-aa0f472aa20c","status":"new","receivedAt":"2026-12-05T14:20:34.679Z","duplicate":false},"row":{"local_id":"68cd522e-402c-460b-8d68-aa0f472aa20c","priority":"medium","status":"new","description":null,"score":45}}
SOS-08 kind=sos-only status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"SOS-08","kind":"sos-only","description":null,"status":201,"elapsedMs":3,"body":{"id":"970d93ed-3f82-4647-b1f5-daebaefa4065","localId":"81214f52-a5af-482f-89ba-dba2032a6ede","status":"new","receivedAt":"2026-12-05T14:20:34.682Z","duplicate":false},"row":{"local_id":"81214f52-a5af-482f-89ba-dba2032a6ede","priority":"medium","status":"new","description":null,"score":42}}
SOS-09 kind=sos-only status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"SOS-09","kind":"sos-only","description":null,"status":201,"elapsedMs":3,"body":{"id":"becca93d-9835-436d-8f5d-9de4adb00c6e","localId":"b378281a-0e18-4c64-b6e0-56232005b221","status":"new","receivedAt":"2026-12-05T14:20:34.686Z","duplicate":false},"row":{"local_id":"b378281a-0e18-4c64-b6e0-56232005b221","priority":"medium","status":"new","description":null,"score":55}}
SOS-10 kind=sos-only status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"SOS-10","kind":"sos-only","description":null,"status":201,"elapsedMs":3,"body":{"id":"6cf940d7-6c9e-406b-b09d-69cf7a624381","localId":"90f4ae97-cd06-4202-b062-19ddda8f81b5","status":"new","receivedAt":"2026-12-05T14:20:34.689Z","duplicate":false},"row":{"local_id":"90f4ae97-cd06-4202-b062-19ddda8f81b5","priority":"medium","status":"new","description":null,"score":53}}
ARB-01 kind=arabic-throw status=201 elapsed_ms=4 stored=true priority=high pass=true
  RAW {"id":"ARB-01","kind":"arabic-throw","description":"ماء يغمر البيت 01","status":201,"elapsedMs":4,"body":{"id":"40648a14-7ee7-43a6-834a-9e5f554dd80d","localId":"615e7965-d3dd-4c96-a48a-81fe3b06654f","status":"new","receivedAt":"2026-12-05T14:20:34.693Z","duplicate":false},"row":{"local_id":"615e7965-d3dd-4c96-a48a-81fe3b06654f","priority":"high","status":"new","description":"ماء يغمر البيت 01","arabic_signals":[],"score":60}}
ARB-02 kind=arabic-throw status=201 elapsed_ms=4 stored=true priority=medium pass=true
  RAW {"id":"ARB-02","kind":"arabic-throw","description":"ماء يغمر البيت 02","status":201,"elapsedMs":4,"body":{"id":"73ac580f-d404-4d6d-8b64-1fd4b1b259d2","localId":"a0eb59bf-c30d-4c7d-a7ad-97de52d358b8","status":"new","receivedAt":"2026-12-05T14:20:34.698Z","duplicate":false},"row":{"local_id":"a0eb59bf-c30d-4c7d-a7ad-97de52d358b8","priority":"medium","status":"new","description":"ماء يغمر البيت 02","arabic_signals":[],"score":57}}
ARB-03 kind=arabic-throw status=201 elapsed_ms=3 stored=true priority=high pass=true
  RAW {"id":"ARB-03","kind":"arabic-throw","description":"ماء يغمر البيت 03","status":201,"elapsedMs":3,"body":{"id":"fa28056f-ad33-4137-a9a7-7b3b9ca106c5","localId":"074f6147-46f3-46f3-893e-812edf6199b0","status":"new","receivedAt":"2026-12-05T14:20:34.702Z","duplicate":false},"row":{"local_id":"074f6147-46f3-46f3-893e-812edf6199b0","priority":"high","status":"new","description":"ماء يغمر البيت 03","arabic_signals":[],"score":60}}
ARB-04 kind=arabic-throw status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"ARB-04","kind":"arabic-throw","description":"ماء يغمر البيت 04","status":201,"elapsedMs":3,"body":{"id":"de436466-224c-4b56-b19d-5400b70c1e80","localId":"e188d0c9-b81c-499a-9187-235a5a20c131","status":"new","receivedAt":"2026-12-05T14:20:34.706Z","duplicate":false},"row":{"local_id":"e188d0c9-b81c-499a-9187-235a5a20c131","priority":"medium","status":"new","description":"ماء يغمر البيت 04","arabic_signals":[],"score":58}}
ARB-05 kind=arabic-throw status=201 elapsed_ms=4 stored=true priority=high pass=true
  RAW {"id":"ARB-05","kind":"arabic-throw","description":"ماء يغمر البيت 05","status":201,"elapsedMs":4,"body":{"id":"ee58f7fa-4bed-41bb-ab90-0805b7aecc15","localId":"d74e4388-c3f9-4586-ba8e-ae43bb863bb5","status":"new","receivedAt":"2026-12-05T14:20:34.710Z","duplicate":false},"row":{"local_id":"d74e4388-c3f9-4586-ba8e-ae43bb863bb5","priority":"high","status":"new","description":"ماء يغمر البيت 05","arabic_signals":[],"score":65}}
ARB-06 kind=arabic-throw status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"ARB-06","kind":"arabic-throw","description":"ماء يغمر البيت 06","status":201,"elapsedMs":3,"body":{"id":"b2b15efe-2d31-4624-a849-7e0075a1001d","localId":"f6ee9c71-a6c6-4599-8654-afeccef2b6cf","status":"new","receivedAt":"2026-12-05T14:20:34.714Z","duplicate":false},"row":{"local_id":"f6ee9c71-a6c6-4599-8654-afeccef2b6cf","priority":"medium","status":"new","description":"ماء يغمر البيت 06","arabic_signals":[],"score":40}}
ARB-07 kind=arabic-throw status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"ARB-07","kind":"arabic-throw","description":"ماء يغمر البيت 07","status":201,"elapsedMs":3,"body":{"id":"e44166ed-fef1-42f5-8bbb-b89d9c9ad3ca","localId":"8204f4d1-a0ad-4a6e-9fa8-dcfaaad44a44","status":"new","receivedAt":"2026-12-05T14:20:34.717Z","duplicate":false},"row":{"local_id":"8204f4d1-a0ad-4a6e-9fa8-dcfaaad44a44","priority":"medium","status":"new","description":"ماء يغمر البيت 07","arabic_signals":[],"score":55}}
ARB-08 kind=arabic-throw status=201 elapsed_ms=4 stored=true priority=medium pass=true
  RAW {"id":"ARB-08","kind":"arabic-throw","description":"ماء يغمر البيت 08","status":201,"elapsedMs":4,"body":{"id":"20b53fdf-05de-45dc-abef-66704b5f314f","localId":"4e70c49c-8b1c-4726-8851-41badbcac5e0","status":"new","receivedAt":"2026-12-05T14:20:34.720Z","duplicate":false},"row":{"local_id":"4e70c49c-8b1c-4726-8851-41badbcac5e0","priority":"medium","status":"new","description":"ماء يغمر البيت 08","arabic_signals":[],"score":47}}
ARB-09 kind=arabic-throw status=201 elapsed_ms=4 stored=true priority=medium pass=true
  RAW {"id":"ARB-09","kind":"arabic-throw","description":"ماء يغمر البيت 09","status":201,"elapsedMs":4,"body":{"id":"410208af-e9d2-43ca-a265-d25d76755c4e","localId":"7bc424c5-4ff8-4f63-bc61-5bfe50f85a35","status":"new","receivedAt":"2026-12-05T14:20:34.725Z","duplicate":false},"row":{"local_id":"7bc424c5-4ff8-4f63-bc61-5bfe50f85a35","priority":"medium","status":"new","description":"ماء يغمر البيت 09","arabic_signals":[],"score":55}}
ARB-10 kind=arabic-throw status=201 elapsed_ms=3 stored=true priority=medium pass=true
  RAW {"id":"ARB-10","kind":"arabic-throw","description":"ماء يغمر البيت 10","status":201,"elapsedMs":3,"body":{"id":"3e8181c5-0ef7-44c2-9172-f3b908f07c0a","localId":"9f192a5a-126d-4a6d-8d5e-4c0b5837f755","status":"new","receivedAt":"2026-12-05T14:20:34.729Z","duplicate":false},"row":{"local_id":"9f192a5a-126d-4a6d-8d5e-4c0b5837f755","priority":"medium","status":"new","description":"ماء يغمر البيت 10","arabic_signals":[],"score":53}}

arabic-failure warnings captured (10):
  WARN Arabic analysis failed; saving report without text signals
  WARN Arabic analysis failed; saving report without text signals
  WARN Arabic analysis failed; saving report without text signals
  WARN Arabic analysis failed; saving report without text signals
  WARN Arabic analysis failed; saving report without text signals
  WARN Arabic analysis failed; saving report without text signals
  WARN Arabic analysis failed; saving report without text signals
  WARN Arabic analysis failed; saving report without text signals
  WARN Arabic analysis failed; saving report without text signals
  WARN Arabic analysis failed; saving report without text signals
PASS COUNT: 20/20
```

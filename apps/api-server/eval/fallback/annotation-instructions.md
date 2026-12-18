# Fallback set — annotation instructions

Two team members label all 60 items **independently**, without discussing them
first and without looking at the module's output. Agreement is then measured
with Cohen's kappa; the proposal (§4.2) targets kappa ≥ 0.60. Only after
agreement is measured do you adjudicate the disputed items into a final
reference file.

> The committed `labels.provisional.jsonl` was produced by an AI assistant to
> make the harness runnable. **It is not a reference standard and must not be
> cited as one.** Replace it with two human-annotated files.

## How to do it

1. Copy `items.jsonl` to `labels.<yourname>.jsonl`.
2. For each item keep the `id` and add a `labels` array:

   ```json
   {"id": "fb-001", "labels": ["flooding"]}
   {"id": "fb-045", "labels": ["none"]}
   ```

3. Do not edit, reorder, or delete items. Do not look at the other annotator's file.
4. Check agreement:

   ```bash
   cd apps/api-server
   npx tsx eval/fallback/agreement.ts --a eval/fallback/labels.omer.jsonl \
       --b eval/fallback/labels.waleed.jsonl --items eval/fallback/items.jsonl
   ```

## The six categories

Label what the text **states or clearly implies is happening**, not what might
happen next and not how urgent you personally judge it.

| Category   | Label when the text indicates | Do not label for |
|---|---|---|
| `flooding` | Water where it should not be: wadi in spate, flooded road, water entering buildings, a vehicle or person in water | Rain alone, a water supply outage, water prices |
| `fire`     | Active fire, smoke, something burning or igniting | A controlled cooking or barbecue fire, heat |
| `injury`   | A person hurt or medically in danger: bleeding, fracture, unconsciousness, suffocation, acute pain | A broken object |
| `trapped`  | People unable to leave or be reached: besieged, stuck, confined, cut off | A road closure with nobody stated to be stuck |
| `danger`   | Explicit danger or a call for help: explosion risk, emergency declared, a plea for rescue | A thank-you to rescuers, a scheduled drill |
| `collapse` | Structure or ground failing: building or wall collapse, rockslide, subsidence, cracking | A person or object falling, an aircraft landing |

## Rules

- **Multiple labels are allowed and expected.** "A family besieged in the house
  by the water" is `["flooding", "trapped"]`.
- **Every item needs a label.** Items with no hazard signal get `["none"]`.
  An empty array means "not annotated" and the harness will skip the row,
  which would silently remove it from the precision denominator.
- **`none` and a category are mutually exclusive.** Never write `["none", "fire"]`.
- **Negation means `none`.** "There is no danger, thank God" is `["none"]` even
  though the word "danger" appears. The module currently has no negation
  handling, so these items are where it is expected to fail — that is the
  point of including them, so do not soften the label to match the module.
- **Judge the text only.** Ignore what the hazard icon or GPS would have said;
  this evaluates the text module in isolation.
- **Label the reported hazard, not the cause.** "The roof collapsed after the
  rain" is `["collapse"]`, not `["collapse", "flooding"]`, unless water is
  itself reported as a present problem.
- **Non-Arabic or contentless text is `["none"]`** unless an Arabic hazard term
  appears in it.

## Borderline cases, resolved in advance

So the two annotators do not diverge on avoidable ambiguity:

- A person stuck in a vehicle in water → `["flooding", "trapped"]`.
- Smoke causing suffocation → `["fire", "injury"]`.
- A gas smell with explosion feared → `["danger"]`; no `fire` unless something is burning.
- Someone falling off a ladder and fracturing a leg → `["injury"]` only; `collapse` is for structures and ground.
- A bridge reported damaged and unsafe → `["collapse"]`.
- Heavy rain with no stated consequence → `["none"]`; rain is weather, and weather already enters the priority score through its own signal.

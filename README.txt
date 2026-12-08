THE DISCOUNT DOORMAN — free giveaway from Build It With AI, Episode 52
https://www.youtube.com/@jonathangatz

WHAT IT IS
One self-contained HTML page that works your register's discounts like a doorman works a
guest list. Your discount policy — every code, its cap, its window, who may approve it —
is the list. Every discount, comp and promo code on the checks export gets checked at the
door: discounts under no code, codes on no policy row, promos still ringing months after
they ended, manager comps nobody signed, and caps quietly ignored. Evidence on the side:
servers whose discount rate towers over the shop median. Everything runs in your browser.
Nothing is uploaded.

FILES
  tool.html        the real tool (open it, press "Try the sample restaurant")
  index.html       the landing page
  PROMPTS.txt      the three exact prompts from the episode
  v1.html + v1_engine.js   the first build — WRONG ON PURPOSE, kept runnable, annotated
  v2.html + v2_engine.js   the ruthless rebuild — WRONG the other way, kept runnable
  SPEC.md          the written contract both implementations were built from
  checker.py       an independent Python implementation of the same spec
                   (python3 checker.py policy.csv checks.csv)
  sample/          Branchwater Kitchen & Bar — a fictional restaurant, three months of
                   checks, every fault planted on purpose (incl. a wrecked export)
  discount-doorman-kit.zip   all of the above in one download

YOUR OWN FILES
Export your checks (or orders) report as CSV and retitle the columns to match the headers
printed on each drop zone. Then type your policy file yourself — ten minutes, one row per
discount code: Code, Name, Kind (percent or amount), Max, Starts, Ends (blank = open),
Approver (any or manager). That small file is the entire advantage: the register remembers
every dollar it took off, but what you actually authorized lives nowhere until you write
it down. The three dials — retired-code grace, cap forgiveness, heavy-hand threshold —
are yours to set. A flag is a question for a five-minute conversation, never a verdict on
a person. Your best server might also run the loyalty program. Ask first.

Fictional sample data. Not legal or accounting advice.

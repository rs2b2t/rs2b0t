[Manual](README.md) › Quests

# Quests

A quest module is a pure `decide(QuestSnapshot) → QuestStep`; the engine owns
provisioning, the queue, the watchdog and execution.

## Pages

| Page | Covers |
|---|---|
| [Module shape](reference/quest-module-shape.md) | what a quest def looks like |
| [Quest engine](reference/quest-engine.md) | quest state, provisioning, the queue and watchdog |
| [Kits and pack room](reference/quest-kits-and-room.md) | kits by id, room at the bank, banked draws, food redraw, the drop guard |
| [Preparation and recovery](decisions/quest-preparation-recovery.md) | training, supply gathering, restart and abort behavior |
| [Stranded walk-out](reference/quest-stranded.md) | leaving a place no bank walk leaves, before parking |
| [Quest preparation audit](reference/quest-preparation-audit.md) | requirements and recovery caveats for all 63 quests |
| [Exec primitives](reference/quest-primitives.md) | the shared step executors |
| [Fight model](reference/quest-fight-model.md) | pricing a fight from content stats before it starts |
| [Fight step](reference/quest-fight-step.md) | the shared fight loop, when it leaves a fight, and the prayer hold |
| [Prayer flicking](reference/prayer-flicking.md) | Protect from Melee up only for the ticks a foe swings on |
| [Covers](reference/quest-covers.md) | tiles a foe cannot get beside, checked against its own steps, and casting from them |
| [Fight survey](reference/quest-fight-survey.md) | the lowest levels that win each quest fight, and the levels the bot asks for |
| [Death guard](reference/quest-death-guard.md) | the escape teleport a fight carries, and the near-death caps that park a quest |
| [Eligibility](reference/quest-eligibility.md) | requirement gating, official reqs vs bot-proven floors |
| [Why quest state is not read from varps](decisions/quest-state-not-varps.md) | what the client cannot see, and what to read instead |
| [Add a quest](how-to/add-a-quest.md) | the six steps, and which def to start from |
| Quest pitfalls: [the map](decisions/quest-pitfalls.md), [engine behaviour](decisions/quest-pitfalls-engine.md), [habits](decisions/quest-pitfalls-habits.md), [per-quest](decisions/quest-pitfalls-2.md), [later quests](decisions/quest-pitfalls-3.md), [Fight Arena](decisions/quest-pitfalls-4.md), [Clock Tower](decisions/quest-pitfalls-5.md), [Nature Spirit](decisions/quest-pitfalls-6.md), [Shield of Arrav](decisions/quest-pitfalls-7.md), [Sea Slug](decisions/quest-pitfalls-8.md), [Murder Mystery](decisions/quest-pitfalls-9.md), [Monk's Friend](decisions/quest-pitfalls-10.md), [Tribal Totem](decisions/quest-pitfalls-11.md), [Hazeel Cult](decisions/quest-pitfalls-12.md), [Fishing Contest](decisions/quest-pitfalls-13.md), [Tai Bwo Wannai Trio](decisions/quest-pitfalls-14.md), [Biohazard](decisions/quest-pitfalls-15.md), [Holy Grail](decisions/quest-pitfalls-16.md), [Tree Gnome Village](decisions/quest-pitfalls-17.md), [Shades of Mort'ton](decisions/quest-pitfalls-18.md), [Gertrude's Cat](decisions/quest-pitfalls-19.md), [The Grand Tree](decisions/quest-pitfalls-20.md), [Scorpion Catcher](decisions/quest-pitfalls-21.md), [Eadgar's Ruse](decisions/quest-pitfalls-22.md), [Sheep Herder](decisions/quest-pitfalls-23.md), [Temple of Ikov](decisions/quest-pitfalls-24.md), [Temple of Ikov: the route](decisions/quest-pitfalls-25.md), [Temple of Ikov: the fights](decisions/quest-pitfalls-26.md), [Observatory Quest](decisions/quest-pitfalls-27.md), [The Dig Site](decisions/quest-pitfalls-28.md), [Underground Pass: the map](decisions/quest-pitfalls-29.md), [Underground Pass: reach](decisions/quest-pitfalls-30.md), [Underground Pass: the live legs](decisions/quest-pitfalls-31.md), [Big Chompy Bird Hunting](decisions/quest-pitfalls-32.md), [The Fremennik Trials](decisions/quest-pitfalls-33.md), [Regicide](decisions/quest-pitfalls-34.md), [Hero's Quest](decisions/quest-pitfalls-35.md), [Legends Quest](decisions/quest-pitfalls-36.md), [Legends Quest live](decisions/quest-pitfalls-37.md) | the lessons each quest paid for in live runs |

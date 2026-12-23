# Guided Match — coaching export

> **For agents and content editors.** Full verbatim coaching for the fixed Guided Match (frozen lesson / Fritz-authored line).
>
> **Canonical code source:** `client/src/learn/guidedLessonNotes.ts` (`RAW_NOTES_FROM_MARKDOWN` → `GUIDED_LESSON_COACHING_BY_VISIBLE_STEP`)
>
> **Polished narrative draft:** `guided_racehorse_dominoes_lesson_notes_polished.md`
>
> **Runtime wiring:** `client/src/learn/lessonV2.ts` → `applyGuidedLessonCoachingText()` applies notes to each **player `play`** event in visible-step order.
>
> **UI:** `client/src/learn/LessonCoachPanel.tsx` splits `coachingText` on double newlines into “Fritz’s coaching tips”.
>
> Generated from `guidedLessonNotes.ts` — do not hand-edit this file; regenerate or edit the TypeScript source.

---

## How visible steps map to the lesson

- **60** coaching blocks total — one per **your play** on the frozen guided match.
- **Visible step** (1–60): order the player sees coaching during playback.
- **Lesson event index** (0, 1, 6, 7, …): index on the frozen lesson timeline (gaps are Fritz/bot turns).
- Notes are **not** 1:1 with How to Play pager screens (16 pages).

```
visibleCoachStep = 0
for each lesson event:
  if player play:
    coachingText = GUIDED_LESSON_COACHING_BY_VISIBLE_STEP[visibleCoachStep++]
```

---

## Core lesson themes

This fixed guided game teaches Racehorse Dominoes the way a stronger player sees the board.

1. **More tiles = more power** — Drawing is not always bad. Extra tiles create future chains, especially early.
2. **Think in chains, not single moves** — Prefer the move that starts a sequence, not only immediate points.
3. **Doubles extend control** — Keep your turn alive; shape the board for follow-ups.
4. **Avoid crossing opponent doubles when possible** — More lanes → more opponent scoring chances.
5. **Control the count when you can’t score** — Lower/shape Open Count so Fritz has fewer clean replies.
6. **Track endgame outs** — Go-out, locked boneyard (last 2 tiles), who can still play, race to match target.

**Closing line:** *More tiles create power, doubles create control, and chains win games.*

---

## Master index

| Visible # | Event # | Recommended play |
|-----------|---------|------------------|
| 1 | 0 | Play: 1-1. |
| 2 | 1 | Play: 1-6. |
| 3 | 6 | Play: 5-6 on the 5. |
| 4 | 7 | Play: 6-6. |
| 5 | 8 | Play: 0-4 on the right blank. |
| 6 | 9 | Play off the 4. |
| 7 | 11 | Play off the 4. |
| 8 | 13 | Only legal move |
| 9 | 16 | Go out |
| 10 | 19 | Play: 5-6 for 2 points. |
| 11 | 20 | Play: 2-6. |
| 12 | 23 | Play: 5-3 off the vertical 5 branch. |
| 13 | 24 | Play: 3-3. |
| 14 | 25 | Play: 3-0 on the right tail. |
| 15 | 26 | Only legal move |
| 16 | 28 | Play off the 2 and go out. |
| 17 | 29 | Play: 3-3 and draw. |
| 18 | 30 | Play: 3-5. |
| 19 | 32 | Play: 1-5 on the 1. |
| 20 | 33 | Play: 5-6. |
| 21 | 37 | Play: 1-2. |
| 22 | 42 | Play: 4-0 off the 4. |
| 23 | 43 | Play: 2-5 off the 2-2 branch. |
| 24 | 44 | Play: 2-4. |
| 25 | 46 | Play: 1-6 off the 1. |
| 26 | 51 | Play: 0-4 on the 4. |
| 27 | 53 | Play: 2-6. |
| 28 | 55 | Play: 0-0 and draw. |
| 29 | 56 | Play: 0-1 on the right side. |
| 30 | 58 | Play: 1-1. |
| 31 | 59 | Play: 3-5 on the 3. |
| 32 | 62 | Play: 6-5 on the 6. |
| 33 | 63 | Play: 1-5 off the 1-1 branch. |
| 34 | 64 | Play: 1-3 on the other 1-1 branch. |
| 35 | 66 | Play: 2-1 off the 2. |
| 36 | 68 | Play: 4-4. |
| 37 | 69 | Play: 4-3. |
| 38 | 70 | Play: 0-0 and draw. |
| 39 | 71 | Play: 0-2 on either side. |
| 40 | 73 | Play: 1-3. |
| 41 | 75 | Play: 1-4 on the right side. |
| 42 | 78 | Play: 3-5 on either 3. |
| 43 | 79 | Play: 2-2. |
| 44 | 80 | Play: 3-6. |
| 45 | 81 | Play: 6-6. |
| 46 | 82 | Play: 2-3. |
| 47 | 83 | Play: 2-5. |
| 48 | 84 | Play: 5-6 off the double 6. |
| 49 | 87 | Play: 0-4. |
| 50 | 88 | Play: 4-4. |
| 51 | 89 | Play: 4-3 on the 3. |
| 52 | 90 | Play: 4-6 off the double 4. |
| 53 | 95 | Go out (final tile) |
| 54 | 98 | Only legal move |
| 55 | 100 | Play: 6-0. |
| 56 | 101 | Only legal move |
| 57 | 104 | Play: 4-1. |
| 58 | 106 | Play: 6-4. |
| 59 | 107 | Play: 1-1. |
| 60 | 108 | Play: 4-2 and win. |

---

## UI shell copy (not per-turn)

From `LessonCoachPanel.tsx`:

- Off authored line: “You went off the authored line. This hand continues live from here — coaching follows the live position.”
- Empty recommendation: “Reveal coaching to see the recommended tile and why it works here.” / “Show recommendation to load coaching notes for this turn.”
- Sidebar title: “Fritz’s coaching tips”
- Optimal move label: “Optimal move”

---

## Full coaching text (all 60)

## Opening — drawing for power and early board control

### Visible step 1 · Lesson event 0

**Recommended play:** Play: 1-1.

There are a few good openings here.

The obvious scoring line is to start with the 6-6, then play 6-3, which gives us 3 points right away. That is a totally reasonable move.

But I also notice that we have the 1-1, and no other 1s in our hand. That matters because if we open with the double 1, we are forced to draw.

In normal dominoes, drawing can feel like a punishment. In Racehorse Dominoes, especially early in the hand, drawing can actually be a weapon. More tiles means more future options, more chances to chain, and more ways to keep control later.

So instead of taking the small early score, I would start with the 1-1 and draw.

Play: 1-1.

---

### Visible step 2 · Lesson event 1

**Recommended play:** Play: 1-6.

We only drew two tiles, but that is still fine. The point of that opening was not to guarantee a huge draw. It was to give ourselves a chance to increase our options early.

Now we play the 1-6 and keep looking for future chain opportunities.

Play: 1-6.

---

### Visible step 3 · Lesson event 6

**Recommended play:** Play: 5-6 on the 5.

We have a couple of scoring choices here.

We could play 4-5 on the 4 and score 2 points. That works.

But we can also play 5-6 on the 5 and score the same 2 points. The difference is that 5-6 works better with the rest of our hand because it sets up the 6-6, and then we can follow with 0-4 afterward.

This is the first small example of thinking beyond the current move. If two moves score the same, choose the one that gives your next tile a purpose.

Play: 5-6 on the 5.

---

### Visible step 4 · Lesson event 7

**Recommended play:** Play: 6-6.

Now the setup from the previous move pays off.

We play the 6-6 because doubles keep our turn alive. This also keeps the board working for our hand because we already know we can follow with 0-4 afterward.

Play: 6-6.

---

### Visible step 5 · Lesson event 8

**Recommended play:** Play: 0-4 on the right blank.

Now we finish the little chain by playing 0-4 on the right blank.

This scores 4 points and shows why the earlier 5-6 was better than just taking the same 2 points with 4-5.

The lesson is simple: when two moves score equally, pick the one that creates the better next move.

Play: 0-4 on the right blank.

---

### Visible step 6 · Lesson event 9

**Recommended play:** Play off the 4.

At this point, there is no clean scoring move.

When I cannot score, I usually think about lowering or controlling the count so I do not hand my opponent an easy scoring position. Here, I am also worried about my opponent using the 4-4 if I leave the board in the wrong shape.

I would rather play off a 4 because there are fewer 4s available than 6s. That makes it a little harder for Fritz to immediately punish us.

Play off the 4.

---

### Visible step 7 · Lesson event 11

**Recommended play:** Play off the 4.

Again, there is no scoring move available, so this becomes a positional move.

I want to keep playing off the 4 because it feels safer than opening the 3. If I play 6-3 off the double 6, I risk giving Fritz a strong reply if he has the 3-3.

So the goal here is not to score. The goal is to avoid opening a number that could let Fritz take over the hand.

Play off the 4.

---

### Visible step 8 · Lesson event 13

**Recommended play:** Only legal move

There is only one move available here, so no real decision to make.

Play the only legal move.

---

### Visible step 9 · Lesson event 16

**Recommended play:** Go out

There is no scoring move, but we can go out and end the hand by playing off either the 3 or the 2.

When you can go out, the decision changes. You are no longer just thinking about the count. You are thinking about ending the hand and collecting whatever points are left in your opponent’s tiles.

Go out.


## Hand 2 — opponent doubles and chains

### Visible step 10 · Lesson event 19

**Recommended play:** Play: 5-6 for 2 points.

Usually, when your opponent plays a double, you do not want to cross it unless you have to.

Here, Fritz has played the double, and the safer idea would usually be to play on the left side of the 5 instead of opening the vertical branches. Crossing a double gives the board more lanes, and more lanes usually means more chances for your opponent to score.

But in this position, we do not have a 4, so we cannot fully avoid breaking the double. Since we have to play off the 5, we should at least take the points.

Play: 5-6 for 2 points.

---

### Visible step 11 · Lesson event 20

**Recommended play:** Play: 2-6.

This is a tough spot.

Our main choices are 3-5 and 2-6.

The 3-5 opens more numbers and makes the count higher. That can create more action, but it can also give Fritz more scoring chances.

The 2-6 has a downside too: it may let Fritz score with the 4-4. But even with that risk, I prefer it because it does not open the board as much as 3-5.

Sometimes the best move is not perfectly safe. You are choosing the move that gives away the least.

Play: 2-6.

---

### Visible step 12 · Lesson event 23

**Recommended play:** Play: 5-3 off the vertical 5 branch.

Now we have options.

We can score by adding 3 to the count. There are two ways to do that: playing the 3-3 on the single 3, or playing 5-3.

I prefer 5-3 off the vertical double 5 branch because we also hold the 0-3. That means this move is not just a score; it helps set up the next part of the chain.

This is exactly how I want you to start looking at the board. Do not only ask, “Which move scores?” Ask, “Which scoring move gives me the next move too?”

Play: 5-3 off the vertical 5 branch.

---

### Visible step 13 · Lesson event 24

**Recommended play:** Play: 3-3.

Now we play the 3-3.

The reason this works so well is that we already planned for the 0-3. The double lets us continue the turn, and then we can use the other 3 to keep the count at 10 and score again.

This is the power of chaining: one move scores, the double extends the turn, and the next tile converts the position into more points.

Play: 3-3.

---

### Visible step 14 · Lesson event 25

**Recommended play:** Play: 3-0 on the right tail.

Now we play the 3-0 on the right tail.

This was the follow-up we were building toward. The important part is that this did not happen by accident. We chose the earlier 5-3 because we already saw that this tile could come next.

Play: 3-0 on the right tail.

---

### Visible step 15 · Lesson event 26

**Recommended play:** Only legal move

Only one move is available here.

Play the only legal move.

---

### Visible step 16 · Lesson event 28

**Recommended play:** Play off the 2 and go out.

Only one move is available here, and it lets us go out.

Going out is valuable because you score from your opponent’s remaining tiles. Add up the pips in their hand, divide by 5, then round to the nearest whole number.

For example, if Fritz had 5-5 and 5-0 left, that would be 15 total pips, so we would score 3 points.

Play off the 2 and go out.


## Hand 3 — double-to-draw openings and mid-round

### Visible step 17 · Lesson event 29

**Recommended play:** Play: 3-3 and draw.

Here I again notice a double that does not match anything else in our hand.

We have the 3-3, and no other 3s. That means if we open with the double 3, we are forced to draw.

I usually like this kind of opening because it gives us more tiles and more future power. There are some hands where I would rather take an immediate score, but I would only do that if I already see a strong scoring chain or if the situation clearly calls for quick points.

In general, especially early: more tiles = more power.

Play: 3-3 and draw.

---

### Visible step 18 · Lesson event 30

**Recommended play:** Play: 3-5.

Only one move is available here.

The 3-5 can go on either side.

Play: 3-5.

---

### Visible step 19 · Lesson event 32

**Recommended play:** Play: 1-5 on the 1.

Here I would take the score.

Playing 1-5 on the 1 gives us 2 points. There is no major reason to pass up clean points in this spot.

Play: 1-5 on the 1.

---

### Visible step 20 · Lesson event 33

**Recommended play:** Play: 5-6.

There are no additional scoring moves or obvious chains, so I want to play into the strength of our hand.

We have a few 6s, so playing 5-6 makes sense. It keeps us connected to a number we can use later.

When you cannot score immediately, try to leave the board in a shape that matches the tiles you still hold.

Play: 5-6.

---

### Visible step 21 · Lesson event 37

**Recommended play:** Play: 1-2.

I do not want to cross the 5-5 here.

A good move is 1-2 because we still hold the 2-5. That means we are not just dumping a tile; we are limiting Fritz’s scoring options while keeping a future connection for ourselves.

The idea is to avoid giving Fritz extra lanes while keeping our own hand playable.

Play: 1-2.

---

### Visible step 22 · Lesson event 42

**Recommended play:** Play: 4-0 off the 4.

At this point, a lot of doubles have already been played, so the round may be getting closer to the end.

When the hand is moving toward the endgame, I become more willing to take available points instead of waiting for a perfect chain.

Here we can start with 4-0 off the 4.

Play: 4-0 off the 4.

---

### Visible step 23 · Lesson event 43

**Recommended play:** Play: 2-5 off the 2-2 branch.

Now we can continue by playing 2-5 off the 2-2 branch.

This is another example of using an open double branch to keep the turn moving.

Play: 2-5 off the 2-2 branch.

---

### Visible step 24 · Lesson event 44

**Recommended play:** Play: 2-4.

Only one move is available here.

Play 2-4 off the other 2-2 branch.

Play: 2-4.

---

### Visible step 25 · Lesson event 46

**Recommended play:** Play: 1-6 off the 1.

Only one move is available here.

Play: 1-6 off the 1.


## Hand 4 — holding doubles, positional play, going out

### Visible step 26 · Lesson event 51

**Recommended play:** Play: 0-4 on the 4.

Nothing major stands out to me here.

I would play 0-4 either off the 0 or the 4. Neither choice is dramatically better, but I usually like making the count smaller when convenient. Lowering the count can reduce easy scoring chances for Fritz.

So my preference is to play 0-4 on the 4.

Play: 0-4 on the 4.

---

### Visible step 27 · Lesson event 53

**Recommended play:** Play: 2-6.

Here we can really only play 2-6.

I would not rush to play the 0-0 yet. The double blank is often a useful tile to hold because it can extend a future turn or help build a scoring chain later.

So we keep the double for now and make the required move.

Play: 2-6.

---

### Visible step 28 · Lesson event 55

**Recommended play:** Play: 0-0 and draw.

Now we have to use the 0-0.

Since we have no other blanks, playing it forces us to draw. That is fine. We held it earlier because it was not useful yet, but now the position requires it.

Play: 0-0 and draw.

---

### Visible step 29 · Lesson event 56

**Recommended play:** Play: 0-1 on the right side.

In this position, I would play off the single tail and avoid crossing the double.

Crossing the double gives the board more branches and more ways for Fritz to play. Since we can avoid that, we should.

Play: 0-1 on the right side.

---

### Visible step 30 · Lesson event 58

**Recommended play:** Play: 1-1.

We can score here by playing the 1-1, so we take it.

This is a clean score, and the double also keeps the turn alive.

Play: 1-1.

---

### Visible step 31 · Lesson event 59

**Recommended play:** Play: 3-5 on the 3.

I still do not want to cross the double 1 if I can avoid it.

So I would play 3-5 on the 3. This keeps the board more controlled and avoids opening extra 1 branches for Fritz.

Play: 3-5 on the 3.

---

### Visible step 32 · Lesson event 62

**Recommended play:** Play: 6-5 on the 6.

Perfect. Now we can score by playing 6-5 on the 6.

This gives us 3 points and keeps the position moving in our favor.

Play: 6-5 on the 6.

---

### Visible step 33 · Lesson event 63

**Recommended play:** Play: 1-5 off the 1-1 branch.

Now we follow up with 1-5 off the 1-1 branch for 4 points.

This is why keeping doubles under control matters. When the branch works for our hand, we can use it to extend the turn and convert into more points.

Play: 1-5 off the 1-1 branch.

---

### Visible step 34 · Lesson event 64

**Recommended play:** Play: 1-3 on the other 1-1 branch.

Only one move is available here.

Play: 1-3 on the other 1-1 branch.

---

### Visible step 35 · Lesson event 66

**Recommended play:** Play: 2-1 off the 2.

Only one move is available here.

Play: 2-1 off the 2.

---

### Visible step 36 · Lesson event 68

**Recommended play:** Play: 4-4.

Now we play the 4-4.

The double keeps our turn going, and it sets us up to go out with our final tile.

Play: 4-4.

---

### Visible step 37 · Lesson event 69

**Recommended play:** Play: 4-3.

Now we finish with 4-3 and go out.

Play: 4-3.


## Hand 5 — patience, long chain, boneyard draw rule

### Visible step 38 · Lesson event 70

**Recommended play:** Play: 0-0 and draw.

Usually, opening with 0-0 is not ideal because the double blank can be a great tile to save for a later chain.

We could start with 1-4 or 2-3, but this is another spot where I still like playing the double to draw. Early in the hand, I am willing to give up immediate simplicity to gain more future options.

More tiles = more power.

Play: 0-0 and draw.

---

### Visible step 39 · Lesson event 71

**Recommended play:** Play: 0-2 on either side.

Only one move is available here.

Play: 0-2 on either side.

---

### Visible step 40 · Lesson event 73

**Recommended play:** Play: 1-3.

We have a choice here.

Since we have more 3s than 4s, I would rather play 1-3. This keeps us connected to a number that appears more in our hand.

That is a simple but important rule: when nothing scores, play toward the numbers you can continue using.

Play: 1-3.

---

### Visible step 41 · Lesson event 75

**Recommended play:** Play: 1-4 on the right side.

When you have a lot of tiles, you do not need to force the action immediately.

This is where patience matters. With a big hand, your goal is often to play positional, block useful lanes, and wait until the board lines up for a larger chain.

Nothing huge stands out here, but I like 1-4 on the right side. Part of the idea is that it may bait Fritz into playing the 3-3, which would open more numbers and lanes that are useful for our hand.

We are not just trying to score right now. We are trying to shape the board so our bigger hand becomes powerful later.

Play: 1-4 on the right side.

---

### Visible step 42 · Lesson event 78

**Recommended play:** Play: 3-5 on either 3.

This is the first major position where I want you to start thinking in chains, not just single moves.

Earlier, I talked about how drawing can give you more power because more tiles means more ways to keep your turn alive. This is a great example of that idea.

When I look at this hand, I am not just asking, “What scores right now?” I am asking, “Which move keeps the board working for me so I can keep playing again and again?”

There are a lot of options here, and that can feel overwhelming at first. That is normal. Even strong players can miss long sequences in positions like this. The important thing is not to see every move all at once. The important thing is to recognize the start of a strong chain.

So for this first move, I would begin with 3-5. It scores 2 points, but more importantly, it starts a sequence where I can keep control of the board and continue chaining moves together.

I already see a longer line from here, but I do not want you to memorize it yet. I will walk through the rest one move at a time so you can understand how the chain develops instead of just copying it.

Play: 3-5 on either 3.

---

### Visible step 43 · Lesson event 79

**Recommended play:** Play: 2-2.

Now we continue the chain.

After 3-5, I play 2-2. Doubles are powerful because they let you keep your turn going, so whenever you can use one without losing control, it is usually a strong play.

More importantly, 2-2 keeps the board in a shape that still works for my hand. I am not just playing it because it is available. I am playing it because it leads directly into my next move.

From here, I can follow up with 3-6, which continues the chain and keeps the board open in a way that favors the tiles I still have.

Play: 2-2.

---

### Visible step 44 · Lesson event 80

**Recommended play:** Play: 3-6.

Now we play 3-6.

This move was already set up by the 2-2. When I played the double, I was not just extending my turn. I was making sure I had a clean follow-up.

At this point, the key idea is that each move should already lead into the next one. I am not searching randomly anymore. I am following through on a plan.

Play: 3-6.

---

### Visible step 45 · Lesson event 81

**Recommended play:** Play: 6-6.

Now we continue with 6-6.

I am playing this because I already know my next move is 2-3. The 6-6 changes the board total, and then 2-3 adjusts it to land on a scoring number.

Even though these are two separate moves, I am thinking about them together. The first move sets up the total, and the next move converts it into points.

This is an important idea: start paying attention to the value of your tiles and how they change the count. That helps you see which numbers you need to add or remove to score.

Play: 6-6.

---

### Visible step 46 · Lesson event 82

**Recommended play:** Play: 2-3.

Now we play 2-3.

The previous move set up this scoring move. The 2-3 adjusts the total to land on a scoring number, giving us 5 points.

It also opens the double 2, which lets us continue the chain with another scoring move right after.

Play: 2-3.

---

### Visible step 47 · Lesson event 83

**Recommended play:** Play: 2-5.

Now we finish the scoring part of this sequence with 2-5.

This is the last clean scoring move in the chain. The important lesson is that the points came from planning several tiles ahead, not from finding one lucky move.

Play: 2-5.

---

### Visible step 48 · Lesson event 84

**Recommended play:** Play: 5-6 off the double 6.

Now we finish with 5-6, played off the double 6.

We choose this instead of playing it off a 5 because it lowers the count and ends the turn cleanly.

That matters because once the scoring chain is over, we do not want to leave Fritz an easy reply.

Play: 5-6 off the double 6.

---

### Visible step 49 · Lesson event 87

**Recommended play:** Play: 0-4.

We can score here by playing 0-4 on the 0 branch.

This gives us points immediately, and it also sets up our next move with the 4-4.

Again, the move is valuable because it does two things: it scores now and creates a follow-up.

Play: 0-4.

---

### Visible step 50 · Lesson event 88

**Recommended play:** Play: 4-4.

Now we play our last tile, the 4-4.

Scoring plays and doubles keep your turn alive. If you empty your hand with one while the boneyard can still be drawn, you must draw and continue. If the boneyard is locked, the hand can end.

That may feel strange at first, but it is part of the game. Sometimes the correct move still forces a draw because drawable tiles remain.

Play: 4-4.

---

### Visible step 51 · Lesson event 89

**Recommended play:** Play: 4-3 on the 3.

We can score here by adding 1 to the count.

The best move is 4-3 on the 3.

Play: 4-3 on the 3.

---

### Visible step 52 · Lesson event 90

**Recommended play:** Play: 4-6 off the double 4.

Now we lower the count by playing 4-6 off the double 4.

This is not just about getting rid of a tile. It is about ending the turn in a cleaner, safer board shape.

Play: 4-6 off the double 4.


## Endgame — locked boneyard and match win

### Visible step 53 · Lesson event 95

**Recommended play:** Go out (final tile)

The boneyard is locked at 2 tiles, and Fritz cannot play, so he has to pass.

That is a huge endgame detail. When the boneyard is locked, your opponent cannot just draw into a solution. If they cannot play, they are stuck.

The board is in a scoring position, and we only have one move left, which means we can go out here.

Play the final tile and go out.

---

### Visible step 54 · Lesson event 98

**Recommended play:** Only legal move

Only one move is available here.

Play the only legal move.

---

### Visible step 55 · Lesson event 100

**Recommended play:** Play: 6-0.

Take the point here by playing 6-0.

At this stage of the game, small points matter because we are close to the finish.

Play: 6-0.

---

### Visible step 56 · Lesson event 101

**Recommended play:** Only legal move

Only one move is available here.

Play the only legal move.

---

### Visible step 57 · Lesson event 104

**Recommended play:** Play: 4-1.

I would go with 4-1 here.

The 1-5 is already out, but the 6-5 and 2-5 are not. That means playing the other option may leave Fritz better access to live 5s.

The 4-1 keeps better control of the remaining tiles and avoids giving away the cleaner scoring route.

Play: 4-1.

---

### Visible step 58 · Lesson event 106

**Recommended play:** Play: 6-4.

This is it. We can win the game here.

We can go out cleanly by chaining our last three tiles in this order: 6-4, then 1-1, and finally 4-2.

The important thing is to see that the game is no longer about maximizing a huge chain. It is about finding the clean winning route.

Start with 6-4.

Play: 6-4.

---

### Visible step 59 · Lesson event 107

**Recommended play:** Play: 1-1.

That move scored the 2 points we needed to reach the final score of 60.

Now we continue the turn with 1-1, and then finish the game by going out with 4-2.

The double keeps the turn alive, which lets us complete the final sequence.

Play: 1-1.

---

### Visible step 60 · Lesson event 108

**Recommended play:** Play: 4-2 and win.

Finish the game by going out with 4-2.

This is the clean ending: score the final points, use the double to continue, and go out with the last tile.

Play: 4-2 and win.


---

## Not included (different Learn products)

| Product | Location | Notes |
|---------|----------|-------|
| Older scenario tutorials | `client/src/learn/data/lessons.ts` | `instructionText` / `feedbackText`, not this guided match |
| Live dynamic coach | `client/src/learning/coachMessaging.ts`, `useLearningCoach.ts` | Runtime-generated, not fixed script |
| How to Play pager | `client/src/learn/LearnHowToPlayRacehorse.tsx` | 16 teaching screens, separate copy |

---

## Agent prompt stub

```
Refine Racehorse Guided Match coaching copy.

Source: client/src/learn/guidedLessonNotes.ts — 60 player-play blocks (GUIDED_LESSON_COACHING_BY_VISIBLE_STEP).

Themes: more tiles = power; chains > single moves; doubles extend control; avoid crossing opponent doubles; control count when not scoring; endgame outs + locked boneyard.

Each block should: explain why (not just what), end with explicit Play: tile or Go out, match Racehorse rules (must play, Open Count multiples of 5, pip÷5 race points).

Preserve visible-step order and event-index mapping when editing. Update guidedLessonNotes.ts, then regenerate this doc if needed.
```

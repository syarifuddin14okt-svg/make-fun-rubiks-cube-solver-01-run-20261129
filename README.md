# Rubik's Cube Solver — Two-Phase

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/syarifuddin14okt-svg/make-fun-rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/syarifuddin14okt-svg/make-fun-rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for make.fun's Build the best Rubik's Cube solver
bounty ($175, top 50 paid). One program answers 10 scrambled 3x3x3 cubes
in a single run, as short as it can in the half-turn metric.

## How it works

A from-scratch implementation of Kociemba's two-phase algorithm in a
single `main.ts` (Node 22, no dependencies, nothing installed):

- **Phase 1** drives the cube into the subgroup G1 (corners and edges
  oriented, E-slice edges in the E slice) using twist / flip / slice
  coordinates with combined pruning tables (twist-slice, flip-slice,
  twist-flip), built by breadth-first search at startup.
- **Phase 2** finishes inside G1 using corner-permutation, UD-edge
  permutation and E-slice-permutation coordinates, again with combined
  pruning tables.
- The search is iterative-deepening depth-first over the total solution
  length, so it returns the shortest two-phase solution it finds within
  a fixed node budget. Budgets are node counts, never the wall clock,
  so two runs on the same set write identical bytes.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (54-letter facelet strings, Kociemba order)
and writes `/output/<id>/solution.txt` for each of the 10 instances.

## Practice score

| | Score (of 1,000,000) |
|---|---|
| This entry | **630,433** |
| House baseline (two-phase 1.0.0) | 564,967 |

Solution lengths on the practice set: 20, 21, 20, 21, 20, 20, 20, 19,
20, 20 moves (baseline: all 21–22). Graded locally with the kit's
`grade-local` (process driver); the L1 regrade reproduced the outputs
byte for byte, and two direct runs wrote identical bytes.

import { emptyHand } from "../lib/board";
import { applyRoomCreationOptions } from "../lib/room-creation";
import test from "node:test";
import assert from "node:assert/strict";
import {
  createGame,
  player,
  addPlayer,
  applyAction,
  actor,
  bankRate,
  view,
  normalizeGame,
  advanceClock,
  type Game,
} from "../lib/game";
import { seatsInTurnOrder, seatsAfter } from "../lib/turn-order";
import { chooseMove } from "./autoplay";
import { replayState } from "../lib/match-replay";
import { applyRoomOperation } from "../lib/room-operation";
function lobby(n = 4, mode: "base" | "rush" = "base") {
  const g = createGame("ORDER2", player("host", "Host"), n, false, mode);
  for (let i = 1; i < n; i++) {
    addPlayer(g, player("p" + i, "Player " + i));
  }
  g.players.forEach((p) => {
    p.ready = true;
  });
  return g;
}
function setup(g: Game) {
  const visits: number[] = [];
  while (g.phase.startsWith("setup")) {
    if (g.phase === "setupSettlement") visits.push(actor(g));
    applyAction(g, actor(g), chooseMove(g)!);
  }
  return visits;
}
test("random order chooses the starter, keeps identities and follows snake setup and regular turns", () => {
  const g = lobby(),
    identities = g.players.map((p) => ({ id: p.id, color: p.color }));
  applyAction(g, 0, { type: "start" }, () => 0);
  assert.deepEqual(g.turnOrder, [1, 2, 3, 0]);
  assert.equal(g.active, 1);
  assert(g.log.includes("Turn order: Player 1 → Player 2 → Player 3 → Host."));
  assert.deepEqual(
    g.players.map((p) => ({ id: p.id, color: p.color })),
    identities,
  );
  assert.deepEqual(setup(g), [1, 2, 3, 0, 0, 3, 2, 1]);
  assert.equal(g.active, 1);
  for (const expected of [2, 3, 0, 1]) {
    g.phase = "action";
    applyAction(g, g.active, { type: "end" });
    assert.equal(g.active, expected);
  }
  assert.equal(view(g, "host").me, 0);
  assert.deepEqual(seatsInTurnOrder(view(g, null)), [1, 2, 3, 0]);
  const saved = structuredClone(g);
  normalizeGame(saved);
  assert.deepEqual(saved.turnOrder, g.turnOrder);
  assert.deepEqual(replayState(saved).turnOrder, g.turnOrder);
});
test("rematch clears the previous order and the next start shuffles again", () => {
  const g = lobby();
  applyAction(g, 0, { type: "start" }, () => 0);
  g.phase = "finished";
  applyRoomOperation(
    g,
    { id: "host", aliases: [], account: null },
    { op: "rematch" },
    "player",
  );
  assert.equal(g.phase, "lobby");
  assert.equal(g.turnOrder, undefined);
  assert.equal(view(g, "host").turnOrder, undefined);
  assert.deepEqual(seatsInTurnOrder(g), [0, 1, 2, 3]);
  g.players.forEach(p => { p.ready = true; });
  applyAction(g, 0, { type: "start" }, () => 0.5);
  assert.deepEqual(g.turnOrder, [0, 3, 1, 2]);
  assert.equal(g.active, g.turnOrder![0]);
  assert(g.log.includes("Turn order: Host → Player 3 → Player 1 → Player 2."));
});
test("expanded tables use the same random order for setup and special building", () => {
  for (const n of [2, 6, 12]) {
    const g = lobby(n);
    applyAction(g, 0, { type: "start" }, () => 0);
    const order = seatsInTurnOrder(g);
    assert.deepEqual(setup(g), [...order, ...order.toReversed()]);
    assert.equal(g.active, order[0]);
  }
  const g = lobby(6);
  applyAction(g, 0, { type: "start" }, () => 0);
  setup(g);
  g.phase = "action";
  for (const p of [0, 5])
    applyAction(g, p, { type: "specialBuild", requested: true });
  applyAction(g, 1, { type: "end" });
  assert.equal(actor(g), 5);
  applyAction(g, 5, { type: "pass" });
  assert.equal(actor(g), 0);
  applyAction(g, 0, { type: "pass" });
  assert.equal(g.active, 2);
});
test("rush starts its robber rotation in randomized player order", () => {
  const g = lobby(4, "rush");
  applyAction(g, 0, { type: "start" }, () => 0, 1000);
  setup(g);
  assert.equal(g.rush!.nextRobber, 1);
  assert.deepEqual(seatsAfter(g, 1), [2, 3, 0]);
  let die = 0;
  advanceClock(g, g.rush!.rollAt!, () => (die++ % 2 ? 0.5 : 0.34));
  assert.deepEqual(g.dice, [3, 4]);
  assert.equal(g.rush!.robberOwner, 1);
  assert.equal(g.rush!.nextRobber, 2);
});
test("old saves retain their existing order and different shuffles can choose another starter", () => {
  const g = lobby();
  g.phase = "action";
  g.active = 2;
  normalizeGame(g);
  assert.deepEqual(seatsInTurnOrder(g), [0, 1, 2, 3]);
  applyAction(g, 2, { type: "end" });
  assert.equal(g.active, 3);
  const fresh = lobby();
  applyAction(fresh, 0, { type: "start" }, () => 0.999);
  assert.deepEqual(fresh.turnOrder, [0, 1, 2, 3]);
  assert.equal(fresh.active, 0);
  assert.deepEqual(
    seatsInTurnOrder({ ...fresh, turnOrder: [0, 0, 2, 3] }),
    [0, 1, 2, 3],
  );
});

function pairedGame(n: number) {
  const g = lobby(n);
  applyRoomCreationOptions(g, { pairedTurns: true });
  g.players.forEach(p => { p.ready = true; });
  applyAction(g, 0, { type: "start" }, () => 0.42);
  setup(g);
  return g;
}

test("paired turns follow the shuffled order, including wraparound and reload", () => {
  for (const n of [5, 6]) {
    let g = pairedGame(n);
    const order = seatsInTurnOrder(g);
    for (let i = 0; i < n; i++) {
      const leader = order[i], partner = order[(i + 3) % n];
      assert.equal(g.phase, "roll");
      assert.equal(g.active, leader);
      assert.throws(() => applyAction(g, partner, { type: "specialBuild", requested: true }), /Paired turns/);
      applyAction(g, leader, { type: "roll" }, () => 0.2);
      const dice = [...g.dice];
      applyAction(g, leader, { type: "end" });
      g = normalizeGame(structuredClone(g));
      assert.equal(g.phase, "action");
      assert.equal(actor(g), partner);
      assert.equal(view(g, null).pairedLeader, leader);
      assert.equal(replayState(g).pairedLeader, leader);
      assert.equal(g.turn, i + 1);
      assert.deepEqual(g.dice, dice);
      assert.throws(() => applyAction(g, partner, { type: "roll" }));
      assert.throws(() => applyAction(g, leader, { type: "end" }));
      applyAction(g, partner, { type: "end" });
      assert.equal(g.pairedLeader, null);
      assert.equal(g.active, order[(i + 1) % n]);
      assert.equal(g.turn, i + 2);
    }
  }
});

test("paired player gets a fresh card allowance, bank trades and immediate victory", () => {
  const g = pairedGame(5);
  const [leader, , , partner] = seatsInTurnOrder(g);
  g.phase = "action";
  g.devPlayed = true;
  g.shipMoved = true;
  applyAction(g, leader, { type: "end" });
  assert.equal(g.shipMoved, false);
  const pl = g.players[partner];
  pl.dev.push({ kind: "plenty", bought: 0 }, { kind: "plenty", bought: 0 });
  const plenty = { type: "plenty", resources: { ...emptyHand(), wood: 2 } };
  applyAction(g, partner, plenty);
  assert.throws(() => applyAction(g, partner, plenty), /only one/);
  const give = { ...emptyHand(), wood: bankRate(g, partner, "wood") };
  const want = { ...emptyHand(), ore: 1 };
  pl.hand = { ...give };
  assert.throws(() => applyAction(g, partner, { type: "offer", give, want }), /bank and port/);
  applyAction(g, partner, { type: "bankTrade", give, want });
  assert.equal(pl.hand.ore, 1);
  g.target = 3;
  pl.hand = { ...emptyHand(), ore: 3, wheat: 2 };
  const id = g.board.vertices.find(v => v.owner === partner)!.id;
  applyAction(g, partner, { type: "city", id });
  assert.equal(g.winner, partner);
  assert.equal(g.phase, "finished");
  applyRoomOperation(g, { id: "host", aliases: [], account: null }, { op: "rematch" }, "player");
  assert.equal(g.pairedTurns, true);
  assert.equal(g.pairedLeader, null);
});

test("paired timer expires into the next roll and other table sizes keep their rules", () => {
  const g = pairedGame(6);
  const order = seatsInTurnOrder(g);
  applyAction(g, g.active, { type: "roll" }, () => 0.2);
  const deadline = g.deadline!;
  advanceClock(g, deadline, () => 0.2);
  assert.equal(g.active, order[3]);
  assert.equal(g.deadline, deadline + g.turnSeconds * 1000);
  advanceClock(g, g.deadline!, () => 0.2);
  assert.equal(g.phase, "roll");
  assert.equal(g.active, order[1]);
  for (const n of [4, 7]) {
    const room = pairedGame(n);
    const [first, second] = seatsInTurnOrder(room);
    room.phase = "action";
    if (n === 7) applyAction(room, second, { type: "specialBuild", requested: true });
    applyAction(room, first, { type: "end" });
    assert.equal(room.phase, n === 7 ? "special" : "roll");
    assert.equal(actor(room), second);
  }
});

test("paired turns also hand off correctly in turn-based expansion rooms", () => {
  for (const mode of ["seafarers", "citiesKnights", "seafarersCitiesKnights"] as const) {
    const g = createGame("PAIRS2", player("host", "Host"), 6, false, mode);
    applyRoomCreationOptions(g, { pairedTurns: true, botCount: 4 });
    applyAction(g, 0, { type: "start" }, () => 0.42);
    const order = seatsInTurnOrder(g);
    g.turn = 1;
    g.phase = "action";
    applyAction(g, order[0], { type: "end" });
    assert.equal(actor(g), order[3]);
    assert.equal(g.phase, "action");
    applyAction(g, order[3], { type: "end" });
    assert.equal(actor(g), order[1]);
    assert.equal(g.phase, "roll");
  }
});

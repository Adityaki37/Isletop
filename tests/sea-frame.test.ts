import test from "node:test";
import assert from "node:assert/strict";
import { type Board, type Port, RESOURCES } from "../lib/board";
import { makeBaseBoard } from "../lib/base-maps";
import { seededRandom } from "./seeded-game";
import { createGame, player, addPlayer, applyAction, actor, view, normalizeGame, bankRate } from "../lib/game";
import { chooseMove } from "./autoplay";

type Slot = Port["resource"] | null;
function coastalSlots(b: Board): Slot[] {
  const cx = (Math.min(...b.vertices.map(v => v.x)) + Math.max(...b.vertices.map(v => v.x))) / 2;
  const cy = (Math.min(...b.vertices.map(v => v.y)) + Math.max(...b.vertices.map(v => v.y))) / 2;
  const angle = (id: number) => {
    const e = b.edges[id], a = b.vertices[e.a], c = b.vertices[e.b];
    return Math.atan2((a.y + c.y) / 2 - cy, (a.x + c.x) / 2 - cx);
  };
  const edges = b.edges.filter(e => e.tiles.length === 1).sort((a, c) => angle(a.id) - angle(c.id));
  // Anchor at the northwest edge of the top-left tile.
  const [a, c] = b.tiles[0].vertices.slice(4, 6);
  const start = edges.findIndex(e => e.a === a && e.b === c);
  assert(start >= 0);
  return [...edges.slice(start), ...edges.slice(0, start)]
    .map(e => b.ports.find(p => p.edge === e.id)?.resource ?? null);
}
test("5–6 docks match the 2025 extension diagram on page 2", () => {
  for (const players of [5, 6]) {
    const slots = coastalSlots(makeBaseBoard(players, "baseRandom", seededRandom(players)));
    assert.deepEqual(slots.flatMap((port, i) => port ? [[i, port]] : []), [
      [0, "any"], [3, "sheep"], [7, "any"], [12, "any"], [15, "brick"],
      [18, "sheep"], [21, "ore"], [24, "any"], [27, "wheat"], [30, "any"], [33, "wood"],
    ]);
  }
});

test("Base and Randomized keep the same docks and trades while terrain changes", () => {
  for (let players = 1; players <= 12; players++) {
    const reference = makeBaseBoard(players, "base", seededRandom(1));
    const size = reference.tiles.length;
    const counts = size === 19 ? [4, 1, 1, 1, 1, 1] : size === 30 ? [5, 1, 1, 2, 1, 1]
      : size === 37 ? [6, 1, 1, 2, 1, 1] : [6, 2, 2, 2, 2, 2];
    assert.deepEqual(["any", ...RESOURCES].map(r => reference.ports.filter(p => p.resource === r).length), counts);
    assert(reference.ports.every(p => reference.edges[p.edge].tiles.length === 1));
    assert.equal(new Set(reference.ports.flatMap(p => {
      const edge = reference.edges[p.edge];
      return [edge.a, edge.b];
    })).size, reference.ports.length * 2);
    for (const map of ["base", "baseRandom"] as const) {
      const terrains = new Set<string>();
      for (let seed = 1; seed <= 100; seed++) {
        const b = makeBaseBoard(players, map, seededRandom(seed));
        assert.deepEqual(b.ports, reference.ports);
        terrains.add(JSON.stringify(b.tiles.map(t => t.resource)));
      }
      assert(terrains.size > 1);
    }
  }
});

test("saved frames and harbor access stay stable through setup, rolls, turns and normalization", () => {
  const g = createGame("FRAME2", player("host", "Host"), 4, false, "base", undefined, "baseRandom");
  for (let i = 1; i < 4; i++) addPlayer(g, player(`p${i}`, `Player ${i}`));
  g.players.forEach(p => p.ready = true);
  applyAction(g, 0, { type: "start" }, seededRandom(17));
  const ports = structuredClone(g.board.ports);
  while (g.phase.startsWith("setup")) applyAction(g, actor(g), chooseMove(g)!);
  for (let turn = 0; turn < 12; turn++) {
    applyAction(g, g.active, { type: "roll" }, () => 0.2);
    applyAction(g, g.active, { type: "end" });
    assert.deepEqual(g.board.ports, ports);
    assert.deepEqual(view(g, "host").board.ports, ports);
    assert.deepEqual(normalizeGame(structuredClone(g)).board.ports, ports);
  }
  for (const port of ports) {
    g.board.vertices.forEach(v => v.owner = null);
    g.board.vertices[g.board.edges[port.edge].a].owner = 0;
    for (const resource of RESOURCES) {
      const accessible = ports.filter(p => {
        const e = g.board.edges[p.edge];
        return g.board.vertices[e.a].owner === 0 || g.board.vertices[e.b].owner === 0;
      });
      const expected = accessible.some(p => p.resource === resource) ? 2 : accessible.some(p => p.resource === "any") ? 3 : 4;
      assert.equal(bankRate(g, 0, resource), expected);
    }
  }
});

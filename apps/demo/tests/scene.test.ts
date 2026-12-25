import { withCrowdPreset } from '../src/world/crowd.js';
import { CrowdSimulation } from '@leptoquark1/openage-pfadfinder-crowd';
import { describe, expect, it, vi } from 'vitest';
import { evaluatePreview } from '../src/components/canvasPreview.js';
import { eraseAt, placeAt } from '../src/components/pointerTool.js';
import { CrowdScene, GROUP_RANGES, RESTART_DEBOUNCE_MS } from '../src/world/scene.js';
import { CELL_SIZE } from '../src/world/world.js';

const px = (cell: number) => cell * CELL_SIZE + CELL_SIZE / 2;

function scene(): CrowdScene {
  const s = new CrowdScene();
  s.resize(40, 24);
  s.step(0, 0);
  return s;
}

function run(s: CrowdScene, frames: number, done: () => boolean = () => false, from = 1000): number {
  for (let i = 0; i < frames; i++) {
    if (done()) {
      return i;
    }
    s.step(16, from + i * 16);
  }
  return frames;
}

describe('CrowdScene', () => {
  it('parks one group and lets the second one cross it, stepping aside with the ORCA preset', {
    timeout: 60_000,
  }, () => {
    const s = scene();
    s.applyTemplate('parking');
    expect(s.getGroups().map(g => g.name)).toEqual(['Parked', 'Crossing']);
    s.world.setCrowdSettings(withCrowdPreset(s.world.getCrowdSettings(), 'orca'));
    s.setSpeed(4);
    s.start();
    let yielded = false;
    run(s, 8000, () => {
      yielded ||= s.world
        .getMobs()
        .some(mob => mob.group === s.getGroups()[0]!.id && s.world.agentState(mob) === 'YIELDING');
      return s.getPhase() === 'ended';
    });
    expect(yielded).toBe(true);
    expect(s.getEndReason()).toBe('arrived');
    expect(s.getGroups().map(g => g.arrived)).toEqual(s.getGroups().map(g => g.total));
  });

  it('starts with the crossing: four groups of 30 ± 20 % from corner to opposite corner', () => {
    const s = scene();
    const groups = s.getGroups();
    expect(groups).toHaveLength(4);
    for (const g of groups) {
      expect(g.count).toBeGreaterThanOrEqual(24);
      expect(g.count).toBeLessThanOrEqual(36);
      expect(g.total).toBe(g.count);
    }
    const [nw, ne, se, sw] = groups;
    expect(nw!.start).toEqual({ ne: 2, se: 2 });
    expect(nw!.goal).toEqual(se!.start);
    expect(ne!.goal).toEqual(sw!.start);
    expect(se!.goal).toEqual(nw!.start);
    expect(ne!.start).toEqual({ ne: 37, se: 2 });
    expect(sw!.start).toEqual({ ne: 2, se: 21 });
    expect(s.getPhase()).toBe('setup');
    expect(s.statusText()).toBe('');
  });

  it('waits in the setup, runs after start, and ends once all groups arrived', { timeout: 60_000 }, () => {
    const s = scene();
    const mobs = s.world.getMobs();
    const before = mobs.map(m => ({ x: m.x, y: m.y }));
    run(s, 60);
    expect(mobs.map(m => ({ x: m.x, y: m.y }))).toEqual(before);

    s.setSpeed(4);
    s.start();
    expect(s.getPhase()).toBe('running');
    run(s, 6000, () => s.getPhase() === 'ended');
    expect(s.getPhase()).toBe('ended');
    expect(s.getEndReason()).toBe('arrived');
    expect(s.statusText()).toContain('All groups arrived');
    for (const g of s.getGroups()) {
      expect(g.arrived).toBe(g.total);
      expect(g.finishedAt).not.toBeNull();
    }
    const goals = new Map(s.getGroups().map(g => [g.id, g.goal]));
    for (const mob of mobs) {
      const goal = goals.get(mob.group)!;
      expect(Math.hypot(mob.x - px(goal.ne), mob.y - px(goal.se))).toBeLessThan(6 * CELL_SIZE);
    }
    const t = s.getSimTime();
    run(s, 30, undefined, 200_000);
    expect(s.getSimTime()).toBe(t);
  });

  it('ends as stuck when the goals cannot be reached', () => {
    const s = scene();
    for (let k = 0; k < 12; k++) {
      s.world.paintWall(px(12), px(k));
      s.world.paintWall(px(k), px(12));
    }
    s.world.paintWall(px(12), px(12));
    run(s, 10);
    s.setSpeed(4);
    s.start();
    run(s, 6000, () => s.getPhase() === 'ended');
    expect(s.getPhase()).toBe('ended');
    expect(s.getEndReason()).toBe('stuck');
    expect(s.statusText()).toContain('stuck');
  });

  it('pauses, resumes, runs faster at a higher speed and restarts from the start', () => {
    const distance = (speed: number) => {
      const s = scene();
      s.setSpeed(speed);
      s.start();
      const mob = s.world.getMobs()[0]!;
      const x0 = mob.x;
      const y0 = mob.y;
      run(s, 60);
      return { s, mob, moved: Math.hypot(mob.x - x0, mob.y - y0), x0, y0 };
    };
    const slow = distance(1);
    const fast = distance(2);
    expect(fast.moved).toBeGreaterThan(slow.moved * 1.5);
    expect(fast.s.getSimTime()).toBeCloseTo(slow.s.getSimTime() * 2, 1);

    const { s, mob, x0, y0 } = slow;
    s.pause();
    expect(s.getPhase()).toBe('paused');
    const at = { x: mob.x, y: mob.y };
    const t = s.getSimTime();
    run(s, 30, undefined, 5000);
    expect({ x: mob.x, y: mob.y }).toEqual(at);
    expect(s.getSimTime()).toBe(t);
    expect(s.statusText()).toContain('Paused');
    s.resume();
    run(s, 10, undefined, 6000);
    expect(s.getSimTime()).toBeGreaterThan(t);

    s.restart();
    expect(s.getPhase()).toBe('running');
    expect(s.getSimTime()).toBe(0);
    const first = s.world.getMobs()[0]!;
    expect(Math.hypot(first.x - x0, first.y - y0)).toBeLessThan(1);
    expect(s.getSpeed()).toBe(1);
  });

  it('holds a group back for its delay', () => {
    const s = scene();
    const [first, second] = s.getGroups();
    s.updateGroup(second!.id, { delay: 2 });
    s.start();
    run(s, 30);
    const groups = s.getGroups();
    expect(groups.find(g => g.id === first!.id)!.released).toBe(true);
    expect(groups.find(g => g.id === second!.id)!.released).toBe(false);
    const waiting = s.world.getMobs().filter(m => m.group === second!.id);
    expect(waiting.every(m => Math.hypot(m.x - m.spawnX, m.y - m.spawnY) < CELL_SIZE / 2)).toBe(true);
    run(s, 120, undefined, 3000);
    expect(s.getGroups().find(g => g.id === second!.id)!.released).toBe(true);
  });

  it('edits groups: size, start and goal by tool, added and removed groups, no single mobs', () => {
    const s = scene();
    const id = s.getGroups()[0]!.id;
    s.selectGroup(id);
    s.updateGroup(id, { count: 10 });
    expect(s.getGroups()[0]!.total).toBe(10);
    s.updateGroup(id, { count: 999, speed: -1 });
    expect(s.getGroups()[0]!.count).toBe(GROUP_RANGES.count.max);
    expect(s.getGroups()[0]!.speed).toBe(GROUP_RANGES.speed.min);
    s.updateGroup(id, { count: 8 });

    expect(s.setStartAt(px(10), px(10))).toBe(true);
    expect(s.getGroups()[0]!.start).toEqual({ ne: 10, se: 10 });
    expect(s.setTargetAt(px(20), px(12))).toBe(true);
    expect(s.getGroups()[0]!.goal).toEqual({ ne: 20, se: 12 });
    s.world.paintWall(px(5), px(5));
    expect(s.setTargetAt(px(5), px(5))).toBe(false);
    expect(evaluatePreview(s, 'mob', px(15), px(15))!.valid).toBe(false);
    placeAt(s, 'mob', px(15), px(15), () => {}, false);
    expect(s.getGroups()[0]!.total).toBe(8);
    const mob = s.world.getMobs()[0]!;
    expect(evaluatePreview(s, 'mob', mob.x, mob.y)!.eraseCandidate).toBeNull();
    eraseAt(s, 'mob', mob.x, mob.y, false);
    expect(s.world.getMobs()).toContain(mob);

    const added = s.addGroup();
    expect(s.getGroups()).toHaveLength(5);
    expect(s.getSelectedGroup()).toBe(added);
    expect(s.colorOf(added)).toMatch(/^#/);
    s.removeGroup(added);
    expect(s.getGroups()).toHaveLength(4);
    expect(s.world.getMobs().some(m => m.group === added)).toBe(false);
  });

  it('restarts with changed size, start, speed and delay, once the changes pause', () => {
    const s = scene();
    const [a, b] = s.getGroups();
    s.updateGroup(a!.id, { count: 10 });
    expect(s.getGroups().find(g => g.id === a!.id)!.total).toBe(10);
    s.start();
    run(s, 30);

    s.updateGroup(a!.id, { name: 'Renamed', goal: { ne: 20, se: 2 } });
    run(s, 30, undefined, 1480);
    expect(s.getSimTime()).toBeGreaterThan(0.6);

    for (const count of [11, 12, 13]) {
      s.updateGroup(a!.id, { count });
      run(s, 1, undefined, 2000 + count * 16);
    }
    expect(s.getGroups().find(g => g.id === a!.id)!.total).toBe(10);
    run(s, 1, undefined, 2208 + RESTART_DEBOUNCE_MS);
    expect(s.getPhase()).toBe('running');
    expect(s.getSimTime()).toBeLessThan(0.1);
    expect(s.getGroups().find(g => g.id === a!.id)!.total).toBe(13);

    s.pause();
    s.updateGroup(b!.id, { delay: 3 });
    run(s, 1, undefined, 3000);
    run(s, 1, undefined, 3000 + RESTART_DEBOUNCE_MS);
    expect(s.getPhase()).toBe('running');

    const id = s.addGroup();
    run(s, 1, undefined, 4000);
    run(s, 1, undefined, 4000 + RESTART_DEBOUNCE_MS);
    expect(s.getGroups().find(g => g.id === id)!.total).toBeGreaterThan(0);
    run(s, 10, undefined, 5000);
    s.removeGroup(id);
    run(s, 1, undefined, 6000);
    expect(s.getSimTime()).toBeGreaterThan(0.1);
    expect(s.getGroups().some(g => g.id === id)).toBe(false);
  });

  it('keeps the arrivals when a switch builds a new crowd, and changes options live', { timeout: 60_000 }, () => {
    const s = scene();
    s.setSpeed(4);
    s.start();
    const arrivedPerGroup = () => s.getGroups().map(g => g.arrived);
    run(s, 6000, () => arrivedPerGroup().some(arrived => arrived >= 5));
    const before = arrivedPerGroup();
    expect(before.some(arrived => arrived >= 5)).toBe(true);
    const dispose = vi.spyOn(CrowdSimulation.prototype, 'dispose');
    for (const neighborRadius of [3, 3.5, 5]) {
      s.world.setCrowdSettings({ options: { simulation: { neighborRadius } } });
      run(s, 2);
    }
    expect(dispose).not.toHaveBeenCalled();
    s.world.setCrowdSettings({ math: 'strict' });
    expect(dispose).toHaveBeenCalledTimes(1);
    for (const [group, arrived] of arrivedPerGroup().entries()) {
      expect(arrived).toBeGreaterThanOrEqual(before[group]!);
    }
    dispose.mockRestore();
  });

  it('changes a goal during the run at once', () => {
    const s = scene();
    const g = s.getGroups()[0]!;
    s.start();
    run(s, 20);
    s.updateGroup(g.id, { goal: { ne: 20, se: 2 } });
    run(s, 30, undefined, 3000);
    const mob = s.world.getMobs().find(m => m.group === g.id)!;
    const end = mob.trace.at(-1)!;
    expect(Math.max(Math.abs(end.ne - 20), Math.abs(end.se - 2))).toBeLessThanOrEqual(3);
  });

  it('sends groups under way to their goal again when a smaller view moves it', () => {
    const s = scene();
    s.start();
    run(s, 20);
    const before = new Map(s.getGroups().map(g => [g.id, g.goal]));
    const resent = new Set<number>();
    const send = vi.spyOn(s.world, 'sendToTarget').mockImplementation(mob => {
      resent.add(mob.group);
    });
    s.resize(30, 18);
    send.mockRestore();
    const moved = s.getGroups().filter(g => {
      const prev = before.get(g.id)!;
      return prev.ne !== g.goal.ne || prev.se !== g.goal.se;
    });
    expect(moved.length).toBeGreaterThan(0);
    for (const g of moved) {
      expect(resent.has(g.id)).toBe(true);
    }
  });

  it('cannot start without mobs and resets to the crossing', () => {
    const s = scene();
    for (const g of s.getGroups()) {
      s.removeGroup(g.id);
    }
    expect(s.statusText()).toContain('Add a group');
    s.start();
    expect(s.getPhase()).toBe('setup');
    s.reset();
    expect(s.getGroups()).toHaveLength(4);
  });
});

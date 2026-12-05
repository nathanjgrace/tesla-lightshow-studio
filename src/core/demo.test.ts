import { describe, expect, it } from 'vitest';
import { DEMO_DURATION_MS, demoProject } from './demo';
import { compileProject } from './project';
import { validate } from './validate';
import { VEHICLES } from './vehicles';

describe('demoProject', () => {
  for (const vehicle of VEHICLES) {
    it(`makes a valid looping show for ${vehicle.name}`, () => {
      const project = demoProject(vehicle);
      expect(project.frameCount * project.stepTimeMs).toBe(DEMO_DURATION_MS);
      expect(project.effects.length).toBeGreaterThan(40);
      const own = new Set(vehicle.channels.map((c) => c.id));
      for (const e of project.effects) expect(own.has(e.channel)).toBe(true);
      expect(validate(compileProject(project)).filter((i) => i.severity === 'error')).toEqual([]);
    });
  }
});

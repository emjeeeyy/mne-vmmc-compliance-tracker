import type { EventClassifierService } from './event-classifier.service';
import { MonitoringController } from './monitoring.controller';
import type { MonitoringService } from './monitoring.service';

describe('MonitoringController - the "Last scan" answer', () => {
  it.each([[true], [false]])('says whether the daily check is switched off (%s)', async (paused) => {
    const monitoring = { lastScan: jest.fn().mockResolvedValue(null), isPaused: jest.fn(() => paused) } as unknown as MonitoringService;
    const controller = new MonitoringController(monitoring, {} as EventClassifierService);

    await expect(controller.lastScan()).resolves.toEqual({ lastScan: null, paused });
  });
});

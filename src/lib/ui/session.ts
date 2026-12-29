import { createService } from '#lib/core/service.ts';

// A module is evaluated once per page load, so both pages share this one service: the decisions
// and the log last until a reload.
export const service = createService();

// The default click model (see models/index.ts for all of them). The models themselves live in models/.
import type { ClickModel } from './detector.ts';
import { DEFAULT_CLICK_MODEL_ID, clickModelById } from './models/index.ts';

export const CLICK_MODEL: ClickModel | null = clickModelById(DEFAULT_CLICK_MODEL_ID).model as ClickModel;

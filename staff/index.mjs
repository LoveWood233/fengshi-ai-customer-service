import * as core from './qiyu-staff.js';
import * as panel from './panel.js';

export const create = (core.default ?? globalThis.QiyuStaff).create;
export const mount = (panel.default ?? globalThis.QiyuStaffPanel).mount;

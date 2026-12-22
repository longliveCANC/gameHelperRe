// The tavern has one character selector, one macro registry and one prompt builder per page.
// Both extension modules must coordinate these even on LAN pages without Web Locks.
export const shared=globalThis[Symbol.for('gameHelperRe.tavern')]??={};

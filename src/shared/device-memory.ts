import type { DeviceMemory } from './types';

/** Main memory of this computer. Null when the browser does not tell it. */
export async function readDeviceMemory(): Promise<DeviceMemory | null> {
  try {
    const { capacity, availableCapacity } = await chrome.system.memory.getInfo();
    return {
      totalMB: Math.round(capacity / 1048576),
      freeMB: Math.round(availableCapacity / 1048576),
    };
  } catch {
    return null;
  }
}

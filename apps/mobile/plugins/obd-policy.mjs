// The native ELM327 allow-list (agent/obd-allowlist.json): the exact commands of @remiel/vehicle,
// re-checked here so that a change in the package cannot silently widen what the APK may send.
import { ELM327_ALLOWED_COMMANDS } from '../../../packages/vehicle/src/index.ts';

/** Adapter setup and identification only; no baud, EEPROM, header, filter or monitor commands. */
const READ_ONLY_AT = /^AT(Z|I|@1|E0|L0|S0|H0|H1|SP0|DPN|RV|AT[012]|ST(?!00)[0-9A-F]{2})$/;
const READ_ONLY_OBD = /^(01[0-9A-F]{2}|09(00|02))$/;

export function obdPolicy(commands = ELM327_ALLOWED_COMMANDS) {
  const rejected = commands.filter((command) => !READ_ONLY_AT.test(command) && !READ_ONLY_OBD.test(command));
  if (rejected.length) throw new Error(`ELM327 allow-list is not read-only: ${rejected.join(',')}`);
  if (!commands.length) throw new Error('Empty ELM327 allow-list');
  return [...commands];
}

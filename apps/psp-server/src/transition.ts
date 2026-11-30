import type { PspAlertState, PspNotificationKind, PspTripState } from '@remiel/contracts/psp';

export type TripEvent = 'ping' | 'check_in_due' | 'alert_due' | 'extend' | 'arrived' | 'safe' | 'cancel'
  | 'manual_sos' | 'need_help' | 'operator_ack' | 'operator_close' | 'delivered' | 'completed';

interface State {
  trip: PspTripState;
  alert: PspAlertState | null;
}

interface Transition extends State {
  notify?: PspNotificationKind;
}

export function transition(state: State, event: TripEvent): Transition | null {
  const live = state.trip === 'ARMED' || state.trip === 'TRACKING' || state.trip === 'OVERDUE';
  const active = state.trip === 'ALERT_ACTIVE' || state.trip === 'RECOVERY_PENDING';
  switch (event) {
    case 'ping':
      if (state.trip === 'ARMED') return { ...state, trip: 'TRACKING' };
      if (state.trip === 'ALERT_ACTIVE') return { ...state, trip: 'RECOVERY_PENDING', notify: 'connection_restored' };
      return state;
    case 'check_in_due':
      return state.trip === 'ARMED' || state.trip === 'TRACKING' ? { ...state, trip: 'OVERDUE' } : null;
    case 'alert_due':
      return state.trip === 'OVERDUE' ? { trip: 'ALERT_ACTIVE', alert: 'RAISED', notify: 'alert_raised' } : null;
    case 'manual_sos':
      return live ? { trip: 'ALERT_ACTIVE', alert: 'RAISED', notify: 'alert_raised' } : null;
    case 'extend':
      return live ? { ...state, trip: 'TRACKING' } : null;
    case 'arrived':
      return live ? { ...state, trip: 'COMPLETED' } : null;
    case 'cancel':
      return state.trip === 'ARMED' || state.trip === 'TRACKING' ? { ...state, trip: 'CANCELLED' } : null;
    case 'safe':
      return active ? { trip: 'SAFE_CONFIRMED', alert: 'CLOSED_SAFE', notify: 'closed_safe' } : null;
    case 'need_help':
      return state.trip === 'RECOVERY_PENDING' ? { ...state, trip: 'ALERT_ACTIVE', notify: 'help_confirmed' } : null;
    case 'operator_ack':
      return active ? { ...state, alert: 'OPERATOR_ACK' } : null;
    case 'operator_close':
      return active ? { trip: 'SAFE_CONFIRMED', alert: 'CLOSED_OPERATOR', notify: 'closed_operator' } : null;
    case 'delivered':
      return state.alert === 'RAISED' ? { ...state, alert: 'NOTIFIED' } : null;
    case 'completed':
      return state.trip === 'SAFE_CONFIRMED' ? { ...state, trip: 'COMPLETED' } : null;
  }
}

import {statusFor} from '../../../../lib/geidea-attempts';

// The random reference grants access only to a minimal receipt.
export function GET(request:Request) {
  return statusFor(new URL(request.url).searchParams.get('ref') || '');
}

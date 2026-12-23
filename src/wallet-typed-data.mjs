import { getTypesForEIP712Domain, serializeTypedData, hashTypedData } from 'viem';
import { assert } from './policy.mjs';

// x402's signer callback includes a domain object, but not EIP712Domain in
// its types map. viem serializeTypedData deliberately discards a domain
// when its schema is absent. Explicitly add the schema and verify the
// serialized message has the identical signing digest before showing it.
export function serializeWalletAuthorization(typed) {
  const wire=serializeTypedData({...typed,types:{EIP712Domain:getTypesForEIP712Domain({domain:typed.domain}),...typed.types}});
  const decoded=JSON.parse(wire);
  assert(hashTypedData(decoded)===hashTypedData(typed),'Wallet typed-data serialization changed the authorization digest');
  return wire;
}

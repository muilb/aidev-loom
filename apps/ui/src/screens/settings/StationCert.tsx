// Dấu nhận dạng của chứng chỉ trạm (F17 R2; T-17-22).
/** Chia nhóm bốn ký tự cho dễ so bằng mắt. */
export function Fingerprint({ value }: { value: string }) {
  return <code className="st-cert">{value.replace(/.{4}(?=.)/g, '$& ')}</code>;
}

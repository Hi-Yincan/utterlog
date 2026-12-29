export function Credentials({ label }: { label: string }) {
  return <>
    <label>邮箱<input type="email" required name="email" autoComplete="username" autoCapitalize="none" maxLength={320}/></label>
    <label>密码<input required type="password" name="password" maxLength={1024} autoComplete="current-password"/></label>
    <label>动态验证码<input name="code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" autoComplete="one-time-code" placeholder="启用两步验证时填写"/></label>
    <label>设备名称<input name="device" required autoComplete="off" defaultValue={label} maxLength={60}/></label>
  </>;
}

// 確認の番号などをメールで送る係。送信用のメールの鍵（SMTP）を環境変数に入れたときだけ使える：
//   SMTP_HOST / SMTP_PORT（465 か 587）/ SMTP_USER / SMTP_PASS / MAIL_FROM（なければ SMTP_USER）
// 入っていないときは null。そのときは、アドレスの確認なしで登録でき、パスワードを忘れたときは復元コードを使う
import nodemailer from 'nodemailer';

export function mailerFrom(env) {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) return null;
  const port = +(env.SMTP_PORT || 465);
  const t = nodemailer.createTransport({ host: env.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000, disableFileAccess: true, disableUrlAccess: true });
  return ({ to, subject, text }) => t.sendMail({ from: { name: 'KANADE', address: env.MAIL_FROM || env.SMTP_USER }, to: { name: '', address: to }, subject, text });
}

const END = '\n\n────\nKANADE（楽譜を書くアプリ）から自動で送っています。心当たりがないときは、何もしなくて大丈夫です。';
export const MAILS = {
  code: (what, code) => ({ subject: `KANADE の確認番号：${code}`, text: `${what}ための番号です。\n\n    ${code}\n\nKANADE の画面に入れてください。15分たつと使えなくなります。\nこの番号は、だれにも教えないでください。${END}` }),
  exists: () => ({ subject: 'KANADE：このアドレスはもう登録されています', text: `このメールアドレスのアカウントは、もうあります。\nKANADE の「アカウント」から「ログイン」してください。パスワードを忘れたときは「パスワードを忘れた」を押してください。${END}` }),
  moved: (to) => ({ subject: 'KANADE：メールアドレスが変わりました', text: `KANADE のアカウントのメールアドレスが、${to} に変わりました。\n自分で変えたのなら、何もしなくて大丈夫です。` }),
};

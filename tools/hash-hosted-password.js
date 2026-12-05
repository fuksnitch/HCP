import {hostedPasswordHash} from "../hosting/owner.js";

let password = "";
for await (const chunk of process.stdin) password += chunk.toString("utf8");
password = password.replace(/\r?\n$/, "");
if (password.length < 16 || password.length > 512) {
  console.error("Пароль должен содержать от 16 до 512 символов.");
  process.exitCode = 1;
} else {
  console.log(await hostedPasswordHash(password));
}

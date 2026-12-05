import {passwordHash} from "../auth.js";

let password = "";
for await (const chunk of process.stdin) password += chunk.toString("utf8");
password = password.replace(/\r?\n$/, "");
if (password.length < 12 || password.length > 512) {
  console.error("Пароль должен содержать от 12 до 512 символов.");
  process.exitCode = 1;
} else {
  console.log(passwordHash(password));
}

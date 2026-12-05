try {
  await import("./engine.js");
  document.body.hidden = false;
} catch {
  document.body.hidden = false;
  document.querySelectorAll("body > :not(#loadError, script)").forEach(element => {
    element.hidden = true;
  });
  const error = document.querySelector("#loadError");
  error.textContent = "Не удалось открыть библиотеку. Обновите страницу или войдите в редактор для просмотра черновика.";
  error.hidden = false;
}

const example = document.querySelector("#sample-page");
const themeButtons = document.querySelectorAll("[data-mode]");

for (const button of themeButtons) {
  button.addEventListener("click", () => {
    example.dataset.theme = button.dataset.mode;
    for (const choice of themeButtons) {
      choice.setAttribute("aria-pressed", String(choice === button));
    }
  });
}

const copy = document.querySelector("[data-copy]");
const status = document.querySelector(".copy-status");
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(copy.dataset.copy);
    status.textContent = "Copied to clipboard.";
  } catch {
    status.textContent = "Type chrome://extensions in the Chrome address bar.";
  }
});

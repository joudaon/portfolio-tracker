document.addEventListener("click", (event) => {
  if (!$("#profile-menu").contains(event.target)) setProfileMenuOpen(false);
  const editDividendButton = event.target.closest("[data-edit-dividend]");
  if (editDividendButton) {
    const dividend = dividends.find(
      (item) => item.id === Number(editDividendButton.dataset.editDividend)
    );
    if (dividend) openDataForm("dividend", null, dividend);
    return;
  }
  const deleteDividendButton = event.target.closest("[data-delete-dividend]");
  if (deleteDividendButton) {
    deleteDividend(
      Number(deleteDividendButton.dataset.deleteDividend),
      deleteDividendButton.dataset.dividendTicker
    );
    return;
  }
  const editTransactionButton = event.target.closest("[data-edit-transaction]");
  if (editTransactionButton) {
    const transaction = transactions.find(
      (item) => item.id === Number(editTransactionButton.dataset.editTransaction)
    );
    if (transaction) openDataForm("transaction", transaction);
    return;
  }
  const deleteTransactionButton = event.target.closest("[data-delete-transaction]");
  if (deleteTransactionButton) {
    deleteTransaction(
      Number(deleteTransactionButton.dataset.deleteTransaction),
      deleteTransactionButton.dataset.transactionTicker
    );
    return;
  }
  const deletePositionButton = event.target.closest("[data-delete-position]");
  if (deletePositionButton) {
    deletePosition(
      Number(deletePositionButton.dataset.deletePosition),
      deletePositionButton.dataset.positionTicker
    );
    return;
  }
  const sidebarPortfolio = event.target.closest("[data-select-portfolio]");
  if (sidebarPortfolio) {
    const portfolioId = Number(sidebarPortfolio.dataset.selectPortfolio);
    if (selectedPortfolioId === portfolioId) {
      expandedPortfolioId = expandedPortfolioId === portfolioId ? null : portfolioId;
      renderSidebarPortfolios();
    } else {
      selectPortfolioScope(portfolioId);
    }
    showPage("overview");
    return;
  }
  const positionsLink = event.target.closest("[data-open-positions]");
  if (positionsLink) {
    selectPortfolioScope(Number(positionsLink.dataset.openPositions));
    showPage("positions");
    renderPositions(positionsLink.dataset.positionTicker || "");
    return;
  }
  const portfolioTransactionsLink = event.target.closest("[data-open-portfolio-transactions]");
  if (portfolioTransactionsLink) {
    selectPortfolioScope(Number(portfolioTransactionsLink.dataset.openPortfolioTransactions));
    showPage("transactions");
    renderTransactions();
    return;
  }
  const portfolioSummaryLink = event.target.closest("[data-open-portfolio-summary]");
  if (portfolioSummaryLink) {
    selectPortfolioScope(Number(portfolioSummaryLink.dataset.openPortfolioSummary));
    showPage("overview");
    return;
  }
  const portfolio = event.target.closest("[data-open-portfolio]");
  if (portfolio) {
    showPage("overview");
    openPortfolio(portfolio.dataset.openPortfolio);
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  closeModals();
  if (!$("#profile-theme-menu").classList.contains("hidden")) setProfileMenuOpen(false, true);
});

initializeTheme();
api("/api/auth/me")
  .then((user) => enterApp(user.email, user.theme_preference))
  .catch((error) => {
    setWorkspaceLoading(false);
    $("#landing").classList.remove("hidden");
    $("#app-shell").classList.add("hidden");
    if (error.status !== 401) showToast(error.message, true);
  });

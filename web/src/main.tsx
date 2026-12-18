import "./polyfill";

import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/figtree";
import "@fontsource/lobster";
import "@solana/wallet-adapter-react-ui/styles.css";
import "./styles.css";

import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, NavLink, Route, Routes } from "react-router-dom";
import { Icon, Logo } from "./components";
import { RPC_URL } from "./config";
import { Admin } from "./pages/Admin";
import { Create } from "./pages/Create";
import { Home } from "./pages/Home";
import { How } from "./pages/How";
import { Launch } from "./pages/Launch";
import { Portfolio } from "./pages/Portfolio";
import { AppWalletProvider, WalletButton } from "./wallet";

function Shell() {
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand"><Logo />undo pad</Link>
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end>Coins</NavLink>
            <NavLink to="/create">Launch</NavLink>
            <NavLink to="/me">My buys</NavLink>
            <NavLink to="/how">How it works</NavLink>
          </nav>
          <a className="xlink" href="https://x.com/undomemepad" target="_blank" rel="noreferrer" aria-label="Undo Pad on X">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
          </a>
          <WalletButton />
        </div>
      </header>
      <nav className="tabbar" aria-label="Main">
        <NavLink to="/" end><Icon name="coins" />Coins</NavLink>
        <NavLink to="/create"><Icon name="plus" />Launch</NavLink>
        <NavLink to="/me"><Icon name="wallet" />My buys</NavLink>
        <NavLink to="/how"><Icon name="info" />How it works</NavLink>
      </nav>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/create" element={<Create />} />
          <Route path="/coin/:mint" element={<Launch />} />
          <Route path="/me" element={<Portfolio />} />
          <Route path="/how" element={<How />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="*" element={<div className="wrap empty">That page doesn’t exist. <Link to="/">See all coins</Link>.</div>} />
        </Routes>
      </main>
      <footer className="footer">
        <div className="wrap">
          <p>
            Refunds return the SOL you paid in, minus the fee shown before you buy. They cover a coin that
            fails to bond; they don’t cover price drops after a coin starts trading. Memecoins are high risk.
            Undo Pad is in beta and its contract has not had a professional audit yet, so keep amounts small.{" "}
            <Link to="/how">How it works</Link>
          </p>
          <p><a href="https://x.com/undomemepad" target="_blank" rel="noreferrer">Follow @undomemepad on X</a></p>
        </div>
      </footer>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed" }}>
      {/* Wallets that support the Wallet Standard (Phantom, Solflare, Backpack...) are found automatically. */}
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>
          <AppWalletProvider>
            <BrowserRouter>
              <Shell />
            </BrowserRouter>
          </AppWalletProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  </React.StrictMode>,
);

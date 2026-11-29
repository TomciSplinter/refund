import { Link } from "react-router-dom";

export function How() {
  return (
    <div className="wrap">
      <h1 className="page-title">How it works</h1>
      <ol className="steps">
        <li>
          <section className="panel">
            <h2>Someone launches a coin</h2>
            <p>
              The coin gets a fixed supply of 1 billion and a deadline. Most of the supply goes on a bonding
              curve: the more that’s bought, the higher the price. Nobody can mint more, and nobody can freeze
              your tokens.
            </p>
          </section>
        </li>
        <li>
          <section className="panel">
            <h2>You buy, and your SOL goes into escrow</h2>
            <p>
              Your SOL is held by the program, not by the coin’s creator or by us. Your tokens are reserved
              for you. Until the coin bonds there is no selling, so nobody can dump on you and take your SOL
              out of escrow.
            </p>
            <p>
              Changed your mind? You can exit before the deadline and get your SOL back minus a small
              early-exit fee. Exits close for the last stretch before the deadline, so a coin that is about to
              bond can’t be pulled apart at the last minute.
            </p>
          </section>
        </li>
        <li>
          <section className="panel">
            <h2>The deadline decides</h2>
            <p>
              <strong>If the curve sells out in time,</strong> the coin has bonded. The escrowed SOL and the
              rest of the supply go straight into a Raydium pool, and the pool’s LP tokens are burned so the
              liquidity can never be pulled. Your tokens are sent to your wallet and you can trade freely.
            </p>
            <p>
              <strong>If it doesn’t,</strong> every buyer is refunded the SOL they paid, minus the refund fee
              shown on the coin’s page. You don’t need to do anything; if the refund hasn’t arrived you can
              also claim it yourself from <Link to="/me">My buys</Link>.
            </p>
          </section>
        </li>
        <li>
          <section className="panel">
            <h2>What the refund doesn’t cover</h2>
            <p>
              The refund protects you from a coin that never takes off. Once a coin has bonded and is trading,
              its price can go anywhere, including to zero, and there are no refunds. Only buy what you can
              afford to lose.
            </p>
          </section>
        </li>
      </ol>
    </div>
  );
}

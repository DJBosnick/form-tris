// a picture fades onto the screen and away again. it never reaches full opacity and never takes clicks or keys, so it can't get in the way of play
export default function Baldi({ seconds, onDone }) {
  return <img className="baldi" src="/img/baldi.png" alt="" style={{ animationDuration: `${seconds}s` }} onAnimationEnd={onDone} />;
}

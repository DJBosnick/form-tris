import { useEffect } from 'react';

// an announcement from an admin. a popup sits in the middle of the screen without dimming or blocking the game, a banner sits on top
export default function Announcement({ note, onClose }) {
  // some announcements close themselves
  useEffect(() => {
    if (!note.seconds) return;
    const id = setTimeout(onClose, note.seconds * 1000);
    return () => clearTimeout(id);
  }, [note.id]);

  const content = (
    <>
      {note.image && <img className="announce-img" src={note.image} alt="" />}
      <div className="announce-text">
        {note.title && <b className="announce-title">{note.title}</b>}
        {note.text && <span>{note.text}</span>}
      </div>
    </>
  );

  if (!note.popup) {
    return (
      <div className={`announce ${note.style}`} role="status">
        {content}
        <button type="button" className="btn small ghost" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }

  return (
    <div className="announce-pop-wrap">
      <div className={`announce-pop ${note.style}`} role="alertdialog">
        <p className="announce-from">Announcement from {note.by}</p>
        {content}
        <button type="button" className="btn small" onClick={onClose}>
          OK
        </button>
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import type { PhoneState } from "../core/api.ts";

/** Signing in to the website, which holds what the phone sends until ripefruit fetches it. */
export function Phone({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<PhoneState | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    void window.fruit.phone().then(setState);
    return window.fruit.onPhone(setState);
  }, []);
  if (!state) return null;
  const run = (f: Promise<PhoneState>) => f.then((s) => { setProblem(""); setState(s); }, (e: Error) => setProblem(e.message));
  return (
    <div className="phone">
      {state.on ? (
        <>
          <p>Signed in. Open tenzinglunn.vercel.app/notes/camera on your phone; what you send becomes a note here.</p>
          <button onClick={() => run(window.fruit.phoneSignOut())}>sign out</button>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(window.fruit.phoneSignIn(String(new FormData(e.currentTarget).get("password") ?? "")));
          }}
        >
          <p>Type the password of the notes page on your website. After that, what you send from your phone becomes a note here.</p>
          <input name="password" type="password" autoFocus aria-label="notes password" />
          <button>sign in</button>
        </form>
      )}
      {problem || state.problem ? <p className="problem">{problem || state.problem}</p> : null}
      <button onClick={onClose}>close</button>
    </div>
  );
}

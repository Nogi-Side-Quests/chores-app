// First-run defaults. Runs only when the database has no users yet.
// Nobody gets a password here: the admin sets each person's password in the web admin panel,
// so the public repo never contains a login.
export function seed(db) {
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) return false;
  const tx = db.transaction(() => {
    const addUser = db.prepare('INSERT INTO users (username, display_name, role, avatar, can_baby_duty) VALUES (?,?,?,?,?)');
    const av = (face, color, hat) => JSON.stringify({ face, color, hat });
    const ids = {};
    for (const [u, name, role, a, baby] of [
      ['orly', 'אורלי', 'parent', av('smiley', '#ff7eb6', 'crown'), 0],
      ['arik', 'אריק', 'parent', av('star', '#5aa9ff', 'cap'), 0],
      ['nogi', 'נגה', 'member', av('star', '#9b5cff', 'horns'), 1],
      ['lia', 'ליה', 'member', av('star', '#3ddc97', 'bow'), 1],
      ['gefen', 'גפן', 'member', av('star', '#ffb020', 'propeller'), 0],
      ['ariel', 'אריאל', 'member', av('star', '#ff5c5c', 'antenna'), 0],
    ]) ids[u] = addUser.run(u, name, role, a, baby).lastInsertRowid;

    const tpl = db.prepare(`INSERT INTO chore_templates (title, icon, points, recurrence, rec_days, due_time, assignee_id, photo_required, mystery_eligible)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    const daily = '[]';
    // [title, icon, points, recurrence, weekdays, due, assignee, photo, mystery]
    for (const t of [
      ['להעמיס את המדיח', 'fork-knife', 10, 'daily', daily, '21:00', ids.gefen, 0, 1],
      ['לפרוק את המדיח', 'bowl-food', 10, 'daily', daily, '17:00', ids.ariel, 0, 1],
      ['לערוך שולחן לארוחת ערב', 'fork-knife', 5, 'daily', daily, '19:00', ids.ariel, 0, 1],
      ['לפנות את השולחן', 'spray-bottle', 5, 'daily', daily, '20:30', ids.gefen, 0, 1],
      ['לסדר את הבלגן בסלון', 'couch', 5, 'daily', daily, '21:30', null, 1, 1],
      ['להוציא את הזבל', 'trash', 5, 'daily', daily, '20:00', null, 0, 1],
      ['לתלות כביסה', 't-shirt', 10, 'weekly', '[0,3]', '18:00', ids.gefen, 0, 1],
      ['לקפל כביסה ולפזר לחדרים', 'basket', 10, 'weekly', '[1,4]', '19:00', ids.ariel, 0, 1],
      ['לסדר את החדר', 'bed', 10, 'weekly', '[5]', '14:00', ids.gefen, 1, 0],
      ['לסדר את החדר', 'bed', 10, 'weekly', '[5]', '14:00', ids.ariel, 1, 0],
      ['לשטוף רצפה', 'drop', 20, 'weekly', '[5]', '13:00', ids.lia, 0, 1],
      ['לנקות שירותים ומקלחת', 'toilet', 20, 'weekly', '[4]', '20:00', ids.nogi, 0, 1],
    ]) tpl.run(...t);

    db.prepare("INSERT INTO roles (name, icon, user_id, points_per_day, due_time) VALUES ('טיפול בכלבים (אוכל, מים, טיול)', 'dog', ?, 5, '21:00')").run(ids.nogi);

    // needs_approval = using it needs a parent's OK. Buying is always instant.
    const item = db.prepare('INSERT INTO store_items (name, icon, price, kind, needs_approval) VALUES (?,?,?,?,?)');
    for (const i of [
      ['פינוק קטן', 'cookie', 30, 'reward', 1],
      ['ערב סרט — את/ה בוחר/ת', 'film-slate', 100, 'reward', 1],
      ['פרס גדול', 'gift', 300, 'reward', 1],
      ['החלפת מטלה', 'arrows-clockwise', 40, 'swap', 1],
      ['כרטיס בקשה', 'ticket', 60, 'request_pass', 0],
      ['הקפאת רצף: יום שפספסת לא מאפס את הרצף', 'snowflake', 50, 'streak_freeze', 0],
    ]) item.run(...i);

    const q = db.prepare('INSERT INTO quest_pool (text, icon, needs_proof) VALUES (?,?,?)');
    for (const x of [
      ['לעשות סדר במגירה או מדף אחד שמזמן לא נגעו בו', 'archive', 1],
      ['לעבור על הארון ולהוציא בגדים שכבר לא עולים', 'dress', 1],
      ['להיות נחמד/ה במיוחד: לעזור למישהו בלי שביקשו', 'heart', 0],
      ['להכין שיעורי בית ולהעלות לבדיקה', 'books', 1],
      ['לכתוב פתק נחמד למישהו בבית', 'envelope-simple', 0],
      ['לקרוא 20 דקות ביום שלושה ימים', 'book-open', 0],
      ['ללמד מישהו בבית משהו שאת/ה יודע/ת', 'brain', 0],
      ['לסדר את המיטה כל בוקר השבוע', 'bed', 0],
    ]) q.run(...x);
  });
  tx();
  return true;
}

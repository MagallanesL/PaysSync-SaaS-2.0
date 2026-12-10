// Isolated browser fixture: replaces Firebase and auth only in this Vite process.
// No real accounts, credentials, network requests or database writes are used.
import { createServer, normalizePath } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const firestoreMock = `
const options = new URLSearchParams(location.search);
const date = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); };
const academy = { name: 'Centro de prueba local', plan: 'pro', status: 'active', subscription: { billingStatus: 'paid', renewsAt: new Date(Date.now()+86400000*25) } };
const store = {
  'academies/local': academy,
  'academies/local/students/ana': { fullName: 'Ana Pérez', dni: '', birthDate: '', phone: '', contactPhone: '', emergencyContactName: '', allergies: '', status: 'active', disciplines: [] },
  'academies/local/students/bruno': { fullName: 'Bruno Díaz', dni: '', birthDate: '', phone: '', contactPhone: '', emergencyContactName: '', allergies: '', status: 'active', disciplines: [] },
  'academies/local/disciplines/danza': { name: 'Danza', billingType: 'monthly_fee', paymentMode: 'monthly', allowPartial: true, price: 20000, active: true },
  'academies/local/fees/overdue': { studentId: 'ana', concept: 'Danza vencida', category: 'other', amount: 20000, paidAmount: 0, dueDate: date(-5), paymentMode: 'one_time', partialAllowed: true },
  'academies/local/fees/future': { studentId: 'bruno', concept: 'Examen futuro', category: 'exam', amount: 15000, paidAmount: 0, dueDate: date(40), paymentMode: 'one_time', partialAllowed: false },
  'academies/local/fees/paid': { studentId: 'ana', concept: 'Matrícula pagada', category: 'enrollment', amount: 10000, paidAmount: 10000, dueDate: date(-10), paymentMode: 'one_time', partialAllowed: false }
};
if (options.has('empty')) for (const key of Object.keys(store)) if (key !== 'academies/local') delete store[key];
if (options.has('assigned') && store['academies/local/students/ana']) store['academies/local/students/ana'].disciplines = [{ disciplineId: 'danza', name: 'Danza', billingType: 'monthly_fee', paymentMode: 'monthly', price: 20000, allowPartial: true }];
const ref = (...parts) => ({ path: parts.filter(p => typeof p === 'string').join('/') });
const snapshot = (path) => ({ id: path.split('/').at(-1), exists: () => path in store, data: () => structuredClone(store[path]) });
export const collection = (db, ...parts) => ref(...parts);
export const doc = (db, ...parts) => ref(...parts);
export const query = (reference) => reference;
export const orderBy = () => null;
export const serverTimestamp = () => new Date();
export async function getDoc(reference) { if (options.get('fail') === 'read') throw Error('Fixture read failure'); return snapshot(reference.path); }
export async function getDocs(reference) { if (options.get('fail') === 'read') throw Error('Fixture read failure'); return { docs: Object.keys(store).filter(key => key.startsWith(reference.path+'/') && key.split('/').length === reference.path.split('/').length+1).map(snapshot) }; }
export async function addDoc(reference, data) { if (options.get('fail') === 'write') throw Error('Fixture write failure'); const id = crypto.randomUUID(); store[reference.path+'/'+id] = structuredClone(data); return { id }; }
export async function updateDoc(reference, data) { if (options.get('fail') === 'write') throw Error('Fixture write failure'); store[reference.path] = { ...store[reference.path], ...structuredClone(data) }; }
`;

export async function createUsabilityServer() {
  return createServer({
    root,
    configFile: false,
    ssr: { noExternal: ["firebase"] },
    server: { host: "127.0.0.1", port: 5180, strictPort: true },
    optimizeDeps: { exclude: ["firebase/firestore"] },
    plugins: [
      {
        name: "isolated-usability-fixture",
        enforce: "pre",
        transformIndexHtml(html) { return html.replace("<title>PaySync</title>", "<title>PaySync · Prueba con datos ficticios</title>"); },
        resolveId(source) { if (source === "firebase/firestore") return "\0fixture-firestore"; },
        load(id) {
          if (id === "\0fixture-firestore") return firestoreMock;
          if (normalizePath(id).endsWith("/src/lib/firebase.ts")) return "export const db = {}; export const auth = {}; export const functions = {};";
          if (normalizePath(id).endsWith("/src/contexts/AuthContext.tsx")) return `
            const role = new URLSearchParams(location.search).get('role') === 'viewer' ? 'viewer' : 'owner';
            const membership = { academyId: 'local', academyName: 'Centro de prueba local', role };
            export function AuthProvider({ children }) { return children; }
            export function useAuth() { return { membership, profile: { displayName: 'Prueba local' }, firebaseUser: { uid: 'local' }, loading: false, isRoot: false, isPreviewMode: false, canWriteAcademyData: role !== 'viewer', academyAccess: { canAccessApp: true, state: 'active' }, logout: async () => {} }; }
          `;
        }
      },
      react()
    ]
});
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await createUsabilityServer();
  await server.listen();
  console.log("Prueba aislada con datos ficticios: http://127.0.0.1:5180/app/dashboard");
  console.log("Opciones al abrir: ?empty=1, ?role=viewer, ?fail=read o ?fail=write. Recargar restaura los datos ficticios.");
}

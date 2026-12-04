import { useEffect, useRef, useState } from "react";
import {
  KeyRound,
  Plus,
  Pencil,
  Trash2,
  ShieldCheck,
  X,
  LoaderCircle,
} from "lucide-react";
import type { AdminPermission } from "../../src/admin-permissions";
import { permissionDependencies } from "../../src/admin-permissions";
import { api, errorMessage } from "./api";

interface Role {
  id: string;
  name: string;
  description: string;
  protected: boolean;
  permissions: AdminPermission[];
  members: number;
}
interface RoleData {
  roles: Role[];
  catalog: {
    code: AdminPermission;
    name: string;
    group: string;
    administratorOnly?: boolean;
  }[];
}
export function Roles({ onChanged }: { onChanged: () => Promise<void> }) {
  const [data, setData] = useState<RoleData>(),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<Role | null | undefined>(),
    [removing, setRemoving] = useState<Role>();
  const sequence = useRef(0);
  async function load() {
    const request = ++sequence.current;
    const next = await api<RoleData>("/admin-roles");
    if (sequence.current === request) {
      setData(next);
      setError("");
    }
  }
  useEffect(() => {
    let active = true;
    const poll = () =>
      void load().catch((failure) => {
        if (active) setError(errorMessage(failure));
      });
    poll();
    const timer = window.setInterval(poll, 30000);
    return () => {
      active = false;
      sequence.current++;
      window.clearInterval(timer);
    };
  }, []);
  async function changed() {
    await load();
    await onChanged();
  }
  return (
    <div className="roles-page">
      <div className="section-heading">
        <div>
          <h2>Cargos e permissões</h2>
          <p>Defina o acesso de cada função. Cada membro possui um cargo.</p>
        </div>
        <button
          className="button primary"
          onClick={() => setEditing(null)}
          disabled={!data}
        >
          <Plus size={17} />
          Criar cargo
        </button>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="billing-success" role="status">
          {notice}
        </div>
      )}
      {!data ? (
        <p className="team-list-loading">
          <LoaderCircle className="spin" />
          Carregando cargos…
        </p>
      ) : (
        <div className="role-cards">
          {data.roles.map((role) => (
            <article className="panel role-card" key={role.id}>
              <div className="role-card-title">
                <span className="management-symbol">
                  <KeyRound size={22} />
                </span>
                <div>
                  <h3>{role.name}</h3>
                  <small>
                    {role.members} {role.members === 1 ? "membro" : "membros"}
                  </small>
                </div>
                {role.protected && (
                  <span className="status-tag green">Protegido</span>
                )}
              </div>
              <p>{role.description || "Cargo personalizado."}</p>
              <span className="role-permission-count">
                {role.protected
                  ? "Controle completo do Nimbo"
                  : `${role.permissions.length} ${role.permissions.length === 1 ? "permissão concedida" : "permissões concedidas"}`}
              </span>
              <div className="role-card-actions">
                <button
                  className="button secondary small"
                  onClick={() => setEditing(role)}
                >
                  <Pencil size={15} />
                  {role.protected ? "Ver permissões" : "Editar cargo"}
                </button>
                {!role.protected && (
                  <button
                    className="button danger-secondary small"
                    onClick={() => setRemoving(role)}
                  >
                    <Trash2 size={15} />
                    Excluir
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {editing !== undefined && data && (
        <RoleDialog
          key={editing?.id ?? "new"}
          role={editing}
          catalog={data.catalog}
          onClose={() => setEditing(undefined)}
          onSave={async (body) => {
            await api(
              editing ? `/admin-roles/${editing.id}` : "/admin-roles",
              editing ? "PATCH" : "POST",
              body,
            );
            setEditing(undefined);
            setNotice(
              "Cargo salvo. As permissões passam a valer nas próximas operações dos membros.",
            );
            await changed().catch(() =>
              setError(
                "Cargo salvo. Os dados serão consultados novamente automaticamente.",
              ),
            );
          }}
        />
      )}
      {removing && (
        <DeleteRole
          role={removing}
          onClose={() => setRemoving(undefined)}
          onConfirm={async () => {
            await api(`/admin-roles/${removing.id}`, "DELETE", {
              confirm: true,
            });
            setRemoving(undefined);
            setNotice("Cargo excluído. O histórico foi preservado.");
            await changed().catch(() =>
              setError(
                "Cargo excluído. Os dados serão consultados novamente automaticamente.",
              ),
            );
          }}
        />
      )}
    </div>
  );
}
function RoleDialog({
  role,
  catalog,
  onClose,
  onSave,
}: {
  role: Role | null;
  catalog: RoleData["catalog"];
  onClose: () => void;
  onSave: (body: {
    name: string;
    description: string;
    permissions: AdminPermission[];
  }) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    [name, setName] = useState(role?.name ?? ""),
    [description, setDescription] = useState(role?.description ?? ""),
    [selected, setSelected] = useState<AdminPermission[]>(
      role?.permissions ?? [],
    );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  function toggle(code: AdminPermission, checked: boolean) {
    const next = new Set(selected);
    if (checked) {
      next.add(code);
      const dependency = permissionDependencies[code];
      if (dependency) next.add(dependency);
    } else {
      next.delete(code);
      for (const key of next)
        if (permissionDependencies[key] === code) next.delete(key);
    }
    setSelected([...next]);
  }
  return (
    <dialog
      ref={ref}
      className="modal role-editor"
      aria-labelledby="role-editor-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal-heading">
        <h2 id="role-editor-title">
          {role?.protected
            ? "Permissões do Administrador"
            : role
              ? "Editar cargo"
              : "Criar cargo"}
        </h2>
        <button
          className="icon-button"
          disabled={busy}
          aria-label="Fechar cargo"
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          void onSave({ name, description, permissions: selected })
            .catch((failure) => setError(errorMessage(failure)))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Nome do cargo
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
            minLength={2}
            maxLength={40}
            disabled={busy || role?.protected}
          />
        </label>
        <label>
          Descrição
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={200}
            disabled={busy || role?.protected}
          />
        </label>
        <p className="field-help">
          Permissões de alteração incluem a consulta correspondente. Gerenciar a
          equipe, os cargos e instalar atualizações é exclusivo do
          Administrador.
        </p>
        <div className="permission-groups">
          {[...new Set(catalog.map((item) => item.group))].map((group) => (
            <fieldset key={group} disabled={busy || role?.protected}>
              <legend>{group}</legend>
              {catalog
                .filter((item) => item.group === group)
                .map((item) => (
                  <label className="permission-option" key={item.code}>
                    <input
                      type="checkbox"
                      checked={selected.includes(item.code)}
                      disabled={
                        busy || role?.protected || item.administratorOnly
                      }
                      onChange={(event) =>
                        toggle(item.code, event.target.checked)
                      }
                    />
                    <span>
                      {item.name}
                      {item.administratorOnly && (
                        <small>Exclusivo do Administrador</small>
                      )}
                    </span>
                  </label>
                ))}
            </fieldset>
          ))}
        </div>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <div className="modal-footer">
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onClose}
          >
            {role?.protected ? "Fechar" : "Cancelar"}
          </button>
          {!role?.protected && (
            <button className="button primary" disabled={busy}>
              {busy && <LoaderCircle size={16} className="spin" />}Salvar cargo
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
function DeleteRole({
  role,
  onClose,
  onConfirm,
}: {
  role: Role;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="delete-role-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal-heading">
        <h2 id="delete-role-title">Excluir cargo?</h2>
        <button
          className="icon-button"
          aria-label="Cancelar exclusão do cargo"
          onClick={onClose}
          disabled={busy}
        >
          <X size={20} />
        </button>
      </div>
      <p>
        O cargo <strong>{role.name}</strong> deixará de estar disponível.
        Membros e convites válidos precisam ser reatribuídos ou revogados antes
        da exclusão.
      </p>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      <div className="modal-footer">
        <button className="button secondary" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
        <button
          className="button danger-primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError("");
            void onConfirm()
              .catch((failure) => setError(errorMessage(failure)))
              .finally(() => setBusy(false));
          }}
        >
          Excluir cargo
        </button>
      </div>
    </dialog>
  );
}

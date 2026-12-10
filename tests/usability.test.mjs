import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { create, act } from "react-test-renderer";
import { MemoryRouter } from "react-router-dom";
import { createUsabilityServer } from "./usability-preview.mjs";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const textOf = (node) => typeof node === "string" ? node : (Array.isArray(node) ? node : node?.children ?? []).map(textOf).join(" ");

async function fixture(pageName, url, run) {
  globalThis.location = new URL(url, "http://localhost");
  globalThis.document = { getElementById: () => null };
  const preferences = new Map();
  globalThis.localStorage = { getItem: (key) => preferences.get(key) ?? null, setItem: (key, value) => preferences.set(key, value) };
  const server = await createUsabilityServer();
  let renderer;
  async function mount(name, path = url) {
    const module = await server.ssrLoadModule(name === "GettingStartedSettings" ? "/src/components/app/GettingStartedSettings.tsx" : `/src/pages/app/${name}.tsx`);
    await act(async () => {
      const element = React.createElement(MemoryRouter, { initialEntries: [path], future: { v7_startTransition: true, v7_relativeSplatPath: true } }, React.createElement(module[name]));
      if (renderer) renderer.update(element);
      else renderer = create(element);
      await tick();
    });
  }
  try {
    await mount(pageName);
    await run(renderer, mount, preferences);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    await server.close();
    delete globalThis.document;
    delete globalThis.location;
    delete globalThis.localStorage;
  }
}

const button = (renderer, label) => renderer.root.findAllByType("button").find((node) => textOf(node) === label);
const click = async (node) => act(async () => { node.props.onClick(); await tick(); });

test("La pantalla de cobros permite ver cuotas futuras, pagadas y filtrar un alumno", async () => {
  await fixture("FeesPage", "/app/fees?student=ana", async (renderer) => {
    assert.match(textOf(renderer.toJSON()), /Danza vencida/);
    assert.doesNotMatch(textOf(renderer.toJSON()), /Examen futuro/);
    await click(button(renderer, "Ver todos los alumnos"));
    assert.match(textOf(renderer.toJSON()), /Examen futuro/);
    await click(button(renderer, "Pagadas"));
    assert.match(textOf(renderer.toJSON()), /Matrícula pagada/);
    assert.doesNotMatch(textOf(renderer.toJSON()), /Danza vencida/);
  });
});

test("Registrar un pago actualiza el saldo y lo mueve de Por cobrar a Pagadas", async () => {
  await fixture("FeesPage", "/app/fees", async (renderer) => {
    await click(button(renderer, "Registrar pago"));
    await act(async () => { renderer.root.findAllByType("input").filter((node) => node.props.type === "radio")[2].props.onChange(); });
    await act(async () => { renderer.root.findByType("form").props.onSubmit({ preventDefault() {} }); await tick(); });
    assert.equal(renderer.root.findAllByType("form").length, 0);
    assert.match(textOf(renderer.toJSON()), /Pago actualizado/);
    assert.doesNotMatch(textOf(renderer.toJSON()), /Danza vencida/);
    await click(button(renderer, "Pagadas"));
    assert.match(textOf(renderer.toJSON()), /Danza vencida/);
  });
});

test("Un error al guardar conserva el formulario y muestra cómo reintentar", async () => {
  await fixture("FeesPage", "/app/fees?fail=write", async (renderer) => {
    await click(button(renderer, "Registrar pago"));
    await act(async () => { renderer.root.findByType("form").props.onSubmit({ preventDefault() {} }); await tick(); });
    assert.equal(renderer.root.findAllByType("form").length, 1);
    assert.match(textOf(renderer.toJSON()), /No pudimos guardar el pago/);
    assert.equal(button(renderer, "Guardar pago").props.disabled, false);
  });
});

test("Se puede guardar un alumno con nombre y actividad, sin exigir DNI", async () => {
  await fixture("StudentsPage", "/app/students", async (renderer) => {
    await click(button(renderer, "Agregar alumno"));
    const form = renderer.root.findByType("form");
    const inputs = form.findAllByType("input");
    await act(async () => {
      inputs[0].props.onChange({ target: { value: "Alumno de prueba" } });
      inputs.find((node) => node.props.type === "checkbox").props.onChange({ target: { checked: true } });
    });
    assert.equal(inputs.filter((node) => node.props.required).length, 1);
    await act(async () => { renderer.root.findByType("form").props.onSubmit({ preventDefault() {} }); await tick(); });
    assert.equal(renderer.root.findAllByType("form").length, 0);
    assert.match(textOf(renderer.toJSON()), /Alumno de prueba/);
    assert.match(textOf(renderer.toJSON()), /Alumno guardado/);
  });
});

test("Una falla de lectura muestra un error y no afirma que no hay cuotas", async () => {
  await fixture("FeesPage", "/app/fees?fail=read", async (renderer) => {
    assert.match(textOf(renderer.toJSON()), /No pudimos actualizar las cuotas/);
    assert.doesNotMatch(textOf(renderer.toJSON()), /Todavia no hay cuotas generadas/);
  });
});

test("El acceso de consulta carga cuotas sin intentar generarlas y bloquea su edición", async () => {
  await fixture("FeesPage", "/app/fees?role=viewer&assigned=1&fail=write", async (renderer) => {
    assert.match(textOf(renderer.toJSON()), /Danza vencida/);
    assert.doesNotMatch(textOf(renderer.toJSON()), /No pudimos actualizar/);
    assert.equal(button(renderer, "Registrar pago").props.disabled, true);
  });
});

test("El resumen excluye cuotas pagadas de las urgentes y enlaza al alumno correcto", async () => {
  await fixture("AcademyDashboardPage", "/app/dashboard", async (renderer) => {
    assert.match(textOf(renderer.toJSON()), /Danza vencida/);
    assert.doesNotMatch(textOf(renderer.toJSON()), /Matrícula pagada/);
    assert.ok(renderer.root.findAllByProps({ to: "/app/fees?view=pending&student=ana" }).length > 0);
  });
});

test("Un centro nuevo recibe la guía de tres pasos", async () => {
  await fixture("AcademyDashboardPage", "/app/dashboard?empty=1", async (renderer) => {
    assert.match(textOf(renderer.toJSON()), /Empezá por acá/);
    assert.match(textOf(renderer.toJSON()), /Creá una actividad/);
    assert.match(textOf(renderer.toJSON()), /Agregá un alumno/);
    assert.match(textOf(renderer.toJSON()), /Registrá un pago/);
  });
});

test("Ocultar la guía desde Inicio se recuerda al volver y se puede revertir desde Configuración", async () => {
  await fixture("AcademyDashboardPage", "/app/dashboard?empty=1", async (renderer, mount, preferences) => {
    await click(button(renderer, "Ocultar guía"));
    assert.doesNotMatch(textOf(renderer.toJSON()), /Empezá por acá/);
    assert.equal(preferences.get("paysync:getting-started:v1:local:local"), "hidden");
    await mount("GettingStartedSettings");
    const checkbox = renderer.root.findByType("input");
    assert.equal(checkbox.props.checked, false);
    await act(async () => { checkbox.props.onChange({ target: { checked: true } }); });
    assert.match(textOf(renderer.toJSON()), /Preferencia guardada/);
    await mount("AcademyDashboardPage");
    assert.match(textOf(renderer.toJSON()), /Empezá por acá/);
  });
});

test("Desactivar la guía en Configuración oculta el inicio sin quitar la ayuda consultable", async () => {
  await fixture("GettingStartedSettings", "/app/settings?empty=1", async (renderer, mount) => {
    assert.equal(renderer.root.findByType("input").props.checked, true);
    await act(async () => { renderer.root.findByType("input").props.onChange({ target: { checked: false } }); });
    assert.match(textOf(renderer.toJSON()), /Cómo se usa PaySync/);
    assert.equal(renderer.root.findByType("details").props.open, undefined);
    await mount("AcademyDashboardPage");
    assert.doesNotMatch(textOf(renderer.toJSON()), /Empezá por acá/);
  });
});

# -*- coding: utf-8 -*-
"""
InfiniteMatrix_AutoCheck.py -- проверка проекта по лабораторной «Infinite Matrix».

Запуск в редакторе Unreal:
  Tools -> Execute Python Script...  -> выбрать этот файл
или из Output Log (режим Python):
  py "<путь>/InfiniteMatrix_AutoCheck.py"

Скрипт ничего не меняет, только проверяет и пишет отчёт в Saved/InfiniteMatrix_Report.txt
"""

import unreal

REPORT = []
OK = "  [OK]   "
BAD = "  [НЕТ]  "
WARN = "  [!]    "


def p(line=""):
    REPORT.append(line)
    unreal.log(line)


def has_asset(path):
    return unreal.EditorAssetLibrary.does_asset_exist(path)


# --------------------------------------------------------------------------- 1
def check_assets():
    p("=" * 78)
    p("1. АССЕТЫ")
    p("=" * 78)
    need = [
        "/Game/InfiniteMatrix/Blueprints/BP_Player",
        "/Game/InfiniteMatrix/Blueprints/BP_Tunnel",
        "/Game/InfiniteMatrix/Blueprints/BP_TunnelSpawner",
        "/Game/InfiniteMatrix/UI/WBP_Restart",
        "/Game/InfiniteMatrix/Maps/TutorialMap",
    ]
    for a in need:
        p((OK if has_asset(a) else BAD) + a)


# --------------------------------------------------------------------------- 2
def check_defaults():
    """Значения по умолчанию у переменных (ForwardSpeed=2000, RotateSpeed=30, IsDead=False)."""
    p("")
    p("=" * 78)
    p("2. ЗНАЧЕНИЯ ПЕРЕМЕННЫХ ПО УМОЛЧАНИЮ")
    p("=" * 78)
    rules = [
        ("/Game/InfiniteMatrix/Blueprints/BP_Player.BP_Player", "ForwardSpeed", 2000.0),
        ("/Game/InfiniteMatrix/Blueprints/BP_Tunnel.BP_Tunnel", "RotateSpeed", 30.0),
        ("/Game/InfiniteMatrix/Blueprints/BP_Tunnel.BP_Tunnel", "IsDead", False),
    ]
    for bp_path, prop, expect in rules:
        try:
            bp = unreal.load_object(None, bp_path)
            if not bp:
                p(BAD + "%s не найден" % bp_path)
                continue
            gen = unreal.load_object(None, bp.generated_class().get_path_name())
            cdo = unreal.get_default_object(gen) if gen else None
            if not cdo:
                p(WARN + "%s: нет CDO (сначала Compile)" % prop)
                continue
            val = cdo.get_editor_property(prop)
            ok = abs(float(val) - float(expect)) < 0.01 if isinstance(expect, float) else (val == expect)
            p((OK if ok else BAD) + "%s.%s = %s (должно быть %s)" % (
                bp_path.rsplit(".", 1)[-1], prop, val, expect))
        except Exception as e:
            p(WARN + "%s.%s: не удалось прочитать (%s)" % (bp_path.rsplit(".", 1)[-1], prop, e))


# --------------------------------------------------------------------------- 3
def _nodes(graph):
    try:
        return list(graph.get_editor_property("nodes"))
    except Exception:
        return []


def _pins(node):
    try:
        return list(node.get_editor_property("pins"))
    except Exception:
        return []


def _pin_name(pin):
    try:
        return str(pin.get_editor_property("pin_name"))
    except Exception:
        try:
            return str(pin.pin_name)
        except Exception:
            return ""


def _default(pin):
    try:
        return str(pin.get_editor_property("default_value"))
    except Exception:
        return ""


def _linked(pin):
    try:
        return len(pin.get_editor_property("linked_to"))
    except Exception:
        try:
            return len(pin.linked_to)
        except Exception:
            return 0


def _graphs(bp):
    out = {}
    try:
        for g in bp.get_editor_property("ubergraph_pages"):
            out[g.get_name()] = g
    except Exception:
        pass
    try:
        for g in bp.get_editor_property("function_graphs"):
            out[g.get_name()] = g
    except Exception:
        pass
    return out


def _node_titles(graph):
    titles = []
    for n in _nodes(graph):
        try:
            t = n.get_class().get_name()
        except Exception:
            t = "?"
        extra = ""
        try:
            extra = str(n.get_editor_property("function_reference").get_editor_property("member_name"))
        except Exception:
            pass
        if not extra:
            try:
                extra = str(n.get_editor_property("variable_reference").get_editor_property("member_name"))
            except Exception:
                pass
        titles.append((t, extra))
    return titles


def check_graphs():
    """Проверяем, что в графах есть нужные узлы и функции."""
    p("")
    p("=" * 78)
    p("3. ГРАФЫ: нужные события, функции, ноды")
    p("=" * 78)

    plan = {
        "/Game/InfiniteMatrix/Blueprints/BP_Player.BP_Player": {
            "графы-функции": ["DisplayRestart", "RestartGame"],
            "ноды/события": ["ReceiveTick", "ReceiveBeginPlay", "AddActorWorldOffset",
                             "CreateWidget", "AddToViewport", "SetInputMode", "SetShowMouseCursor",
                             "Branch", "AddLocalRotation"],
        },
        "/Game/InfiniteMatrix/Blueprints/BP_Tunnel.BP_Tunnel": {
            "графы-функции": ["RandomizeWall"],
            "ноды/события": ["ReceiveTick", "AddLocalRotation", "OnComponentBeginOverlap",
                             "OnComponentHit", "CastToBP_Player", "SetStaticMesh", "DestroyActor",
                             "K2_SetIsDead"],
        },
        "/Game/InfiniteMatrix/Blueprints/BP_TunnelSpawner.BP_TunnelSpawner": {
            "графы-функции": ["SpawnTunnel", "SpawnTunnelAtSpawnPoint", "SpawnInitialTunnels"],
            "ноды/события": ["ReceiveBeginPlay", "SpawnActorFromClass", "K2_ForLoop",
                             "GetValid", "IsValid", "K2_AddTunnelSpawner", "K2_RandomizeWall"],
        },
    }

    for bp_path, spec in plan.items():
        short = bp_path.rsplit(".", 1)[-1]
        bp = unreal.load_object(None, bp_path)
        if not bp:
            p(BAD + short + " не найден")
            continue
        graphs = _graphs(bp)
        p("")
        p("--- " + short + "  (графов: %d)" % len(graphs))

        # функции
        for fn in spec["графы-функции"]:
            found = any(fn.lower() in name.lower() for name in graphs)
            p((OK if found else BAD) + "функция " + fn)

        # ноды по всем графам
        all_titles = []
        for g in graphs.values():
            all_titles += _node_titles(g)
        flat = " ".join(t + " " + e for t, e in all_titles)

        for needle in spec["ноды/события"]:
            # OnComponent* события живут в именах pin/событий; проверяем по строкам нод
            found = needle.lower() in flat.lower()
            if not found:
                # ищем по именам переменных в пинах (дин. делегаты)
                for g in graphs.values():
                    for n in _nodes(g):
                        for pin in _pins(n):
                            if needle.lower() in _pin_name(pin).lower():
                                found = True
            p((OK if found else BAD) + "нода/событие " + needle)

        # счётчики
        counts = {}
        for t, e in all_titles:
            key = e or t
            counts[key] = counts.get(key, 0) + 1
        interesting = {k: v for k, v in counts.items() if k in (
            "AddActorWorldOffset", "AddLocalRotation", "Branch", "K2_SetIsDead", "SetStaticMesh",
            "SpawnActorFromClass", "K2_ForLoop", "RandomizeWall", "SpawnTunnelAtSpawnPoint",
            "K2_AddTunnelSpawner", "K2_SetNewestTunnel")}
        if interesting:
            p("       " + ", ".join("%s x%d" % (k, v) for k, v in sorted(interesting.items())))


# --------------------------------------------------------------------------- 4
def check_map():
    p("")
    p("=" * 78)
    p("4. УРОВЕНЬ TutorialMap: есть ли BP_TunnelSpawner")
    p("=" * 78)
    try:
        eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    except Exception:
        eas = None
        p(WARN + "EditorActorSubsystem недоступен (UE4): проверь вручную: на уровне должен быть один BP_TunnelSpawner, BP_Tunnel — удалён")
        return
    if not eas:
        return
    actors = eas.get_all_level_actors()
    spawners = [a for a in actors if "TunnelSpawner" in a.get_class().get_name()]
    tunnels = [a for a in actors if a.get_class().get_name().startswith("BP_Tunnel_")]
    p((OK if spawners else BAD) + "BP_TunnelSpawner на уровне: %d (нужен 1)" % len(spawners))
    p((OK if not tunnels else WARN) + "BP_Tunnel вручную на уровне: %d (должно быть 0)" % len(tunnels))


# --------------------------------------------------------------------------- main
def main():
    p("")
    p("ПРОЕКТ:          " + str(unreal.Paths.project_dir()))
    p("ВЕРСИЯ ДВИЖКА:   " + str(unreal.SystemLibrary.get_engine_version()))
    p("")
    try:
        check_assets()
        check_defaults()
        check_graphs()
        check_map()
    except Exception as e:
        p("ОШИБКА ПРОВЕРКИ: %s" % e)

    bad = sum(1 for l in REPORT if l.startswith(BAD))
    warn = sum(1 for l in REPORT if l.startswith(WARN))
    p("")
    p("=" * 78)
    p("ИТОГ: замечаний [НЕТ] = %d, предупреждений [!] = %d" % (bad, warn))
    if bad == 0:
        p("Проект соответствует инструкции. Можно нажимать Play.")
    else:
        p("Что не найдено — смотри выше; в ЧЕК-ЛИСТ.md есть точные шаги и значения.")
    p("=" * 78)

    try:
        path = unreal.Paths.project_saved_dir() + "InfiniteMatrix_Report.txt"
        with open(path, "w", encoding="utf-8") as f:
            f.write("\n".join(REPORT))
        unreal.log("Отчёт сохранён: " + path)
    except Exception as e:
        unreal.log_warning("Не удалось сохранить отчёт: %s" % e)


main()

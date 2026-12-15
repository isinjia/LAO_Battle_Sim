# -*- coding: utf-8 -*-
"""디펜스(E:\\LAO_MINI_GAME\\5_LAO_Defence)의 SD 리그 제작 도구를 빌려, 시뮬레이터에 없는 철충 모델 리그를 sd/mobs 에 만든다.

디펜스 쪽 파일은 고치지 않는다. 그 도구를 불러와 철충 목록(ENEMIES)과 출력 폴더(OUT)만 이 실행 안에서 바꾼다.
(유니티 메시 추출 작업 폴더 tools/unity_ref/proj 는 디펜스 것을 같이 쓴다.)

사용:
  python tools/build_mob_rigs.py setup  NightChickM_N Stalker_B0108 ...   유니티 추출 작업 목록 만들기
  (그 뒤 유니티 일괄 실행: RefMesh.Run — 아래 print 참고)
  python tools/build_mob_rigs.py build  NightChickM_N Stalker_B0108 ...   리그 만들기 → sd/mobs/e_<모델>.js
인자는 유니티 monster 폴더의 Model_MP_<인자>.prefab 이름이다.
"""
import os, sys

DEF_TOOLS = r"E:/LAO_MINI_GAME/5_LAO_Defence/tools"
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "sd", "mobs")

sys.path.insert(0, DEF_TOOLS)
sys.path.insert(0, os.path.join(DEF_TOOLS, "unity_ref"))
import build_sd as B  # noqa: E402

cmd, models = sys.argv[1], sys.argv[2:]
for m in models:
    B.ENEMIES[m] = "Model_MP_" + m
ids = ["e_" + m for m in models]
if cmd == "setup":
    import setup as S  # noqa: E402
    sys.argv = [sys.argv[0]] + ids
    S.main()
    proj = os.path.join(DEF_TOOLS, "unity_ref", "proj")
    print("다음: Unity.exe -batchmode -nographics -quit -projectPath %s -executeMethod RefMesh.Run -logFile <로그>" % proj)
elif cmd == "build":
    B.OUT = OUT
    for uid in ids:
        B.build(uid)

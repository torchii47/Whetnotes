"""Running code blocks: off unless this computer allows it, then Python, Java, JavaScript, C, C++, shell and Lisp,
with output, errors, time limits and stopping. Languages that aren't installed here are skipped."""
import json
import time
import unittest

from tests.support import AppTest
from tests.whet_test_tools import has


class Runner(AppTest):
    def allow(self, on=True, timeout=30):
        self.app.state.mkdir(parents=True, exist_ok=True)
        (self.app.state / "settings-local.json").write_text(json.dumps({"codeRun": on, "codeTimeout": timeout}))

    def run_code(self, lang, code, wait=60):
        r = self.app.post("/api/run", {"action": "start", "lang": lang, "code": code})
        self.assertEqual(r["_status"], 200, r)
        end = time.time() + wait
        while not r["done"] and time.time() < end:
            time.sleep(0.1)
            r = self.app.post("/api/run", {"action": "poll", "id": r["id"]})
        self.assertTrue(r["done"], r)
        r["out"] = "".join(o["text"] for o in r["output"] if o["stream"] == "out")
        r["err"] = "".join(o["text"] for o in r["output"] if o["stream"] == "err")
        r["info"] = "".join(o["text"] for o in r["output"] if o["stream"] == "info")
        return r

    def test_off_by_default(self):
        r = self.app.post("/api/run", {"action": "start", "lang": "python", "code": "print(1)"})
        self.assertEqual(r["_status"], 403)
        self.assertFalse(self.app.get("/api/settings")["codeRun"])

    def test_synced_settings_cant_turn_it_on(self):
        (self.app.home / "settings.json").write_text(json.dumps({"codeRun": True}))
        self.assertEqual(self.app.post("/api/run", {"action": "start", "lang": "python", "code": "print(1)"})["_status"], 403)
        self.assertFalse(self.app.get("/api/settings")["codeRun"])

    def test_preferences_turn_it_on_for_this_computer_only(self):
        self.app.put("/api/settings", {"codeRun": True})
        self.assertNotIn("codeRun", json.loads((self.app.home / "settings.json").read_text()))
        self.assertTrue(json.loads((self.app.state / "settings-local.json").read_text())["codeRun"])
        self.assertEqual(self.run_code("python", "print('hi')")["out"], "hi\n")

    def test_python_output_errors_and_exit_code(self):
        self.allow()
        r = self.run_code("python", "import sys\nprint('to out')\nprint('to err', file=sys.stderr)\nsys.exit(3)")
        self.assertEqual(r["out"], "to out\n")
        self.assertIn("to err", r["err"])
        self.assertEqual((r["status"], r["exit"]), ("failed", 3))

    def test_unicode_survives(self):
        self.allow()
        self.assertEqual(self.run_code("py", "print('naïve ☕ 日本')")["out"], "naïve ☕ 日本\n")

    def test_time_limit_and_stop(self):
        self.allow(timeout=1)
        r = self.run_code("python", "import time\nprint('start', flush=True)\ntime.sleep(30)")
        self.assertEqual(r["status"], "timeout")
        self.assertLess(r["seconds"], 10)
        self.allow(timeout=60)
        s = self.app.post("/api/run", {"action": "start", "lang": "python", "code": "import time\ntime.sleep(30)"})
        time.sleep(0.5)
        self.app.post("/api/run", {"action": "stop", "id": s["id"]})
        for _ in range(100):
            s = self.app.post("/api/run", {"action": "poll", "id": s["id"]})
            if s["done"]:
                break
            time.sleep(0.1)
        self.assertEqual(s["status"], "stopped")

    def test_no_input_so_reading_doesnt_hang(self):
        self.allow(timeout=10)
        r = self.run_code("python", "import sys\nprint(repr(sys.stdin.read()))")
        self.assertEqual(r["out"], "''\n")

    def test_unknown_language_and_empty_code(self):
        self.allow()
        self.assertEqual(self.app.post("/api/run", {"action": "start", "lang": "cobol", "code": "x"})["_status"], 400)
        self.assertEqual(self.app.post("/api/run", {"action": "start", "lang": "python", "code": "  "})["_status"], 400)

    def test_languages_list(self):
        langs = {l["lang"]: l for l in self.app.get("/api/run-langs")["languages"]}
        self.assertEqual(set(langs), {"python", "java", "lisp", "javascript", "c", "cpp", "bash", "zsh", "powershell"})
        self.assertTrue(langs["python"]["found"])

    @unittest.skipUnless(has("node"), "Node.js isn't installed")
    def test_javascript(self):
        self.allow()
        self.assertEqual(self.run_code("js", "console.log([1,2,3].map(x => x * 2).join(','))")["out"], "2,4,6\n")

    @unittest.skipUnless(has("cc", "gcc", "clang"), "no C compiler")
    def test_c_and_compile_errors(self):
        self.allow()
        r = self.run_code("c", '#include <stdio.h>\n#include <math.h>\nint main(void){ printf("%.0f\\n", sqrt(16)); return 0; }')
        self.assertEqual((r["out"], r["status"]), ("4\n", "finished"))
        bad = self.run_code("c", "int main(void){ return nope; }")
        self.assertEqual(bad["status"], "failed")
        self.assertIn("didn't compile", bad["info"])

    @unittest.skipUnless(has("c++", "g++", "clang++"), "no C++ compiler")
    def test_cpp(self):
        self.allow()
        r = self.run_code("cpp", '#include <iostream>\n#include <vector>\nint main(){ std::vector<int> v{1,2,3}; std::cout << v.size() << "\\n"; }')
        self.assertEqual(r["out"], "3\n")

    @unittest.skipUnless(has("java"), "Java isn't installed")
    def test_java_with_and_without_a_class(self):
        self.allow(timeout=120)
        self.assertEqual(self.run_code("java", 'public class Hello { public static void main(String[] a){ System.out.println("hello"); } }', 150)["out"], "hello\n")
        self.assertEqual(self.run_code("java", 'List<Integer> xs = List.of(1, 2, 3);\nSystem.out.println(xs.size());', 150)["out"], "3\n")

    @unittest.skipUnless(has("bash"), "bash isn't installed")
    def test_shell(self):
        self.allow()
        self.assertEqual(self.run_code("bash", 'for i in 1 2 3; do printf "%s" "$i"; done; echo')["out"], "123\n")

    def test_lisp(self):
        self.allow()
        r = self.run_code("lisp", '(format t "~a~%" (reduce #\'+ (list 1 2 3)))')
        if has("sbcl", "clisp"):
            self.assertEqual(r["out"], "6\n")
        else:
            self.assertEqual(r["status"], "missing")
            self.assertIn("isn't installed", r["info"])


if __name__ == "__main__":
    unittest.main()

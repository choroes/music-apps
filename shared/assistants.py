"""The AI apps that can look at pictures for the guitar and the electric app: Claude Code, Codex (ChatGPT) and Antigravity (Gemini).

Each one is the maker's own command-line app, with the person's own sign-in. The apps never see a password or a key.
ask() runs in a folder that holds only the pictures and notes.json. An assistant may look at those, and may not run commands, write files or use the web.
"""
import json, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

QUIET = {'creationflags': 0x08000000} if sys.platform == 'win32' else {}
AI = {      # key: the name people know, the app it needs, its command, how to see whether someone is signed in, how to sign in
    'claude': dict(name='Claude', app='Claude Code', exe='claude', status=['auth', 'status'], login='claude auth login'),
    'chatgpt': dict(name='ChatGPT', app='Codex', exe='codex', status=['login', 'status'], login='codex login'),
    'gemini': dict(name='Gemini', app='Antigravity CLI', exe='agy', status=['login', '--status'], login='agy login'),
}
# Settings for one Antigravity run: read the pictures in the folder, and nothing else. What needs a yes is refused, because nobody is there to give it.
AGY = {'agentMode': '', 'toolPermission': 'request-review', 'allowNonWorkspaceAccess': False,
       'permissions': {'deny': ['command(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)']}}

def signed_in(a):
    """True or False, or None when the app doesn't say."""
    try: return subprocess.run([shutil.which(a['exe']), *a['status']], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15, **QUIET).returncode == 0
    except (OSError, subprocess.TimeoutExpired): return None

def available():
    """What the page needs to offer the choice."""
    def one(k):
        a = AI[k]; here = bool(shutil.which(a['exe']))
        return dict(id=k, name=a['name'], app=a['app'], login=a['login'], installed=here, signedIn=signed_in(a) if here else None)
    with ThreadPoolExecutor() as p: return list(p.map(one, AI))

def need(k):
    if not shutil.which(AI[k]['exe']): raise ValueError(f"{AI[k]['app']} isn't installed on this computer, so {AI[k]['name']} can't check the notes.")

def ask(k, prompt, schema, pictures, folder, run):
    """Send the prompt and the pictures, and return the answer as data in the shape of `schema`. Raises RuntimeError when there is none."""
    exe = shutil.which(AI[k]['exe'])
    if not exe: raise RuntimeError(f"{AI[k]['app']} was not found.")
    try:
        if k == 'chatgpt':      # takes the pictures with the question, so it needs no tools. The prompt goes in through stdin: codex can be a .cmd file, and Windows garbles long arguments to those
            (folder / 'schema.json').write_text(json.dumps(schema), encoding='utf-8')
            order = 'The pictures are attached in this order: ' + ', '.join(pictures) + '.\nnotes.json:\n' + (folder / 'notes.json').read_text(encoding='utf-8')
            run([exe, 'exec', '-', *(x for p in pictures for x in ('--image', p)), '--output-schema', 'schema.json', '--output-last-message', 'answer.json', '--sandbox', 'read-only',
                 *(x for f in ('shell_tool', 'apps', 'plugins') for x in ('-c', f'features.{f}=false')), '-c', 'web_search="disabled"', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--color', 'never'], 1800, cwd=str(folder), text_in=prompt + '\n' + order)
            return json.loads((folder / 'answer.json').read_text(encoding='utf-8'))
        if k == 'gemini': cmd = [exe, '-p', prompt, '--output-format', 'json', '--json-schema', json.dumps(schema), '--settings', json.dumps(AGY), '--disable-slash-commands', '--print-timeout', '25m']
        else: cmd = [exe, '-p', prompt, '--output-format', 'json', '--json-schema', json.dumps(schema), '--allowedTools', 'Read', '--disallowedTools', 'Bash,Edit,Write,WebFetch,WebSearch,Agent', '--permission-mode', 'dontAsk']
        out = json.loads(run(cmd, 1800, cwd=str(folder)))
    except (OSError, ValueError) as e: raise RuntimeError(f"{AI[k]['name']} gave no usable answer. {e}")
    if out.get('is_error') or not isinstance(out.get('structured_output'), dict): raise RuntimeError(str(out.get('error') or out.get('result') or out.get('response') or f"{AI[k]['name']} gave no usable answer.")[:200])
    return out['structured_output']

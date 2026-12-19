import json,subprocess,os
H=os.path.dirname(os.path.abspath(__file__))
def ask(model,system,text,effort):
    r=subprocess.run(['claude','-p','--model',model,'--effort',effort,'--tools','','--strict-mcp-config','--setting-sources','','--no-session-persistence','--output-format','json','--system-prompt',system],input=text,capture_output=True,text=True,cwd=H+'/empty',timeout=580)
    try:return json.loads(r.stdout)
    except Exception:return {'result':'','is_error':True,'err':(r.stdout+r.stderr)[:400],'total_cost_usd':0}

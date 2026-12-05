from pathlib import Path
import argparse, json, os, re, zipfile

root=Path(__file__).resolve().parent.parent
parser=argparse.ArgumentParser(description='Package the local VS Code companion')
mode=parser.add_mutually_exclusive_group()
mode.add_argument('--install',type=Path)
mode.add_argument('--generic',action='store_true',help='Build a path-free template; setup must configure it locally before use')
parser.add_argument('--out',type=Path,help='Build output directory; defaults to source runtime/')
parser.add_argument('--controls',action='store_true',help='Package the independently activated queue control companion')
args=parser.parse_args()
install=None if args.generic else (args.install or Path(os.environ.get('LOCALAPPDATA', str(root/'runtime')))/'CodexBridge').resolve()
package_file=root/'editor-owner'/('controls-package.json' if args.controls else 'package.json')
package=json.loads(package_file.read_text(encoding='utf-8'))
name,version=package['name'],package['version']
if not re.fullmatch(r'[a-z0-9][a-z0-9-]+',name) or not re.fullmatch(r'\d+\.\d+\.\d+',version):
    raise ValueError('Unsupported companion package identity')
manifest='''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="codex-bridge-owner" Version="1.0.0" Publisher="local"/><DisplayName>Codex Phone Control connection</DisplayName><Description xml:space="preserve">Connect native Codex events and controls to the private phone bridge.</Description><Tags>codex</Tags><Categories>Other</Categories><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.96.2"/></Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>'''
types='''<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="cjs" ContentType="application/javascript"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>'''
if args.controls:
    manifest=manifest.replace('Codex Phone Control connection','Codex Phone Control queue controls')
manifest=manifest.replace('Id="codex-bridge-owner" Version="1.0.0"',f'Id="{name}" Version="{version}"')
target=(args.out or root/'runtime')/f'{name}-{version}.vsix'
target.parent.mkdir(parents=True,exist_ok=True)
with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('extension.vsixmanifest',manifest)
    z.writestr('[Content_Types].xml',types)
    sources=['installation-paths.cjs','settings-ownership.cjs','executable-discovery.cjs','queue-operations.cjs','native-queue-host.cjs','native-discovery.cjs','native-server-queue.cjs','native-admission.cjs','native-review.cjs','draft-operations.cjs','live-draft-renderer.cjs','native-composer-context.cjs','native-view-discovery.cjs','native-resource-entry.cjs','live-draft-webview.cjs','native-draft-bootstrap.cjs','live-draft-late-bootstrap.cjs','editor-channel-auth.cjs','editor-host-client.cjs']
    for name in sources+(['controls-extension.cjs'] if args.controls else ['extension.cjs']):z.write(root/'editor-owner'/name,'extension/'+name)
    z.write(package_file,'extension/package.json')
    z.writestr('extension/bridge.json',json.dumps({'install':str(install)} if install is not None else {'format':1,'install':None}))
print(target)

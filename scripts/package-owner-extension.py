from pathlib import Path
import argparse, json, os, zipfile

root=Path(__file__).resolve().parent.parent
parser=argparse.ArgumentParser(description='Package the local VS Code companion')
parser.add_argument('--install',type=Path,default=Path(os.environ.get('LOCALAPPDATA', str(root/'runtime')))/'CodexBridge')
parser.add_argument('--controls',action='store_true',help='Package the independently activated queue control companion')
args=parser.parse_args()
install=args.install.resolve()
manifest='''<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="codex-bridge-owner" Version="1.0.0" Publisher="local"/><DisplayName>Codex Bridge connection</DisplayName><Description xml:space="preserve">Connect native Codex events and controls to the private phone bridge.</Description><Tags>codex</Tags><Categories>Other</Categories><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.96.2"/></Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>'''
types='''<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="cjs" ContentType="application/javascript"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>'''
if args.controls:
    manifest=manifest.replace('Id="codex-bridge-owner"','Id="codex-bridge-controls"').replace('Codex Bridge connection','Codex Bridge queue controls')
target=root/('runtime/codex-bridge-controls-1.0.0.vsix' if args.controls else 'runtime/codex-bridge-owner-1.0.0.vsix')
target.parent.mkdir(parents=True,exist_ok=True)
with zipfile.ZipFile(target,'w',zipfile.ZIP_DEFLATED) as z:
    z.writestr('extension.vsixmanifest',manifest)
    z.writestr('[Content_Types].xml',types)
    sources=['queue-operations.cjs','native-queue-host.cjs','editor-channel-auth.cjs','editor-host-client.cjs']
    for name in sources+(['controls-extension.cjs'] if args.controls else ['extension.cjs']):z.write(root/'editor-owner'/name,'extension/'+name)
    z.write(root/'editor-owner'/('controls-package.json' if args.controls else 'package.json'),'extension/package.json')
    z.writestr('extension/bridge.json',json.dumps({'install':str(install)}))
print(target)

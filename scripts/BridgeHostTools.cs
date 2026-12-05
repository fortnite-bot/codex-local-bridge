using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Security.Cryptography;
using System.Diagnostics;
using System.IO.Compression;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Web.Script.Serialization;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
class BridgeHostTools {
 [DllImport("shell32.dll", SetLastError=true)] static extern IntPtr CommandLineToArgvW([MarshalAs(UnmanagedType.LPWStr)] string command,out int count);
 [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr pointer);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern uint GetLongPathName(string shortPath,StringBuilder longPath,uint capacity);
 [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);
 static string[] Arguments(string command){int count;IntPtr p=CommandLineToArgvW(command,out count);if(p==IntPtr.Zero)throw new InvalidOperationException();try{var a=new string[count];for(int i=0;i<count;i++)a[i]=Marshal.PtrToStringUni(Marshal.ReadIntPtr(p,i*IntPtr.Size));return a;}finally{LocalFree(p);}}
 static bool SameFile(string a,string b){if(a==null||b==null||!File.Exists(a)||!File.Exists(b))return false;var left=new StringBuilder(32768);var right=new StringBuilder(32768);if(GetLongPathName(Path.GetFullPath(a),left,32768)==0||GetLongPathName(Path.GetFullPath(b),right,32768)==0)return false;return Same(left.ToString(),right.ToString());}
 static bool Same(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
 static void Print(object value){Console.WriteLine(new JavaScriptSerializer().Serialize(value));}

 static bool Within(string root,string file){return Path.GetFullPath(file).StartsWith(Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase);}
 static string IoPath(string path){if(path.StartsWith(@"\\?\UNC\",StringComparison.OrdinalIgnoreCase))path=@"\\"+path.Substring(8);else if(path.StartsWith(@"\\?\",StringComparison.Ordinal))path=path.Substring(4);if(!Path.IsPathRooted(path)||path.StartsWith(@"\\.\",StringComparison.Ordinal))throw new InvalidOperationException("Device paths are not installation directories.");string full=Path.GetFullPath(path);return full.StartsWith(@"\\",StringComparison.Ordinal)?@"\\?\UNC\"+full.Substring(2):@"\\?\"+full;}
 static bool NativeInUse(string root,out int native,out int bridge){
  root=IoPath(root);
  native=bridge=0;string versions=Path.Combine(root,"versions"),data=Path.Combine(root,"data");
  if(Directory.Exists(versions))foreach(string version in Directory.EnumerateDirectories(versions)){if((File.GetAttributes(version)&FileAttributes.ReparsePoint)!=0)return true;string node=Path.Combine(version,"bin","node.exe");if(!File.Exists(node))continue;try{using(var probe=new FileStream(node,FileMode.Open,FileAccess.ReadWrite,FileShare.None)){} }catch{native++;}}
  // Detached native engines are outside the guardian lifecycle. Any still-live
  // recorded PID or listening backend port retains files/data, even if ownership
  // cannot be established. Neither condition authorizes stopping that process.
  string record=Path.Combine(data,"backend.json");if(File.Exists(record))try{var state=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(record));int pid=Convert.ToInt32(state["pid"]);if(pid<1)return true;using(var p=Process.GetProcessById(pid))if(!p.HasExited)native++;}catch(ArgumentException){}catch{native++;}
  try{var config=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(data,"config.json")));int port=Convert.ToInt32(config["backendPort"]);if(port<1024||port>65535)return true;string host=Convert.ToString(config["backendHost"]);if(host!="127.0.0.1"&&host!="::1")return true;using(var socket=new System.Net.Sockets.TcpClient()){var connect=socket.ConnectAsync(host,port);if(!connect.Wait(4000)||socket.Connected)native++;}}catch(AggregateException error){var socketError=error.InnerException as System.Net.Sockets.SocketException;if(socketError==null||socketError.SocketErrorCode!=System.Net.Sockets.SocketError.ConnectionRefused)native++;}catch{native++;}
  return native>0;
 }
 class ProcessIdentity {public bool alive;public string executable,creation;}
 [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,int pid);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr process,uint flags,StringBuilder name,ref int length);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetProcessTimes(IntPtr process,out long creation,out long exit,out long kernel,out long user);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 static ProcessIdentity Identity(int pid){
  using(var process=Process.GetProcessById(pid)){if(process.HasExited)return new ProcessIdentity(){alive=false};IntPtr handle=OpenProcess(0x1000,false,pid);if(handle==IntPtr.Zero)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());try{var image=new StringBuilder(32768);int length=image.Capacity;long created,ended,kernel,user;if(!QueryFullProcessImageName(handle,0,image,ref length)||!GetProcessTimes(handle,out created,out ended,out kernel,out user))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());return new ProcessIdentity(){alive=true,executable=image.ToString(),creation=DateTime.FromFileTimeUtc(created).ToString("o")};}finally{CloseHandle(handle);}}
 }
 static string FileDigest(string file){using(var input=File.OpenRead(file))using(var hash=SHA256.Create())return BitConverter.ToString(hash.ComputeHash(input)).Replace("-","").ToLowerInvariant();}
 static void NoLinks(string root,string file){string current=Path.GetFullPath(file);while(current.Length>=Path.GetFullPath(root).Length){if((File.GetAttributes(current)&FileAttributes.ReparsePoint)!=0)throw new InvalidOperationException("Linked removal entry.");if(Same(current,Path.GetFullPath(root)))break;current=Path.GetDirectoryName(current);}}
 static void DataNoLinks(string root){NoLinks(root,root);foreach(string item in Directory.EnumerateFileSystemEntries(root)){if((File.GetAttributes(item)&FileAttributes.ReparsePoint)!=0)throw new InvalidOperationException("Linked private data retained.");if(Directory.Exists(item))DataNoLinks(item);}}
 static int Cleanup(string root,string id){
  // Extended-length paths avoid the machine-wide long-path registry setting.
  // Keep the same canonical root for containment and every reparse/hash check.
  root=IoPath(root);
  var serializer=new JavaScriptSerializer(){MaxJsonLength=16*1024*1024};string data=Path.Combine(root,"data"),planFile=Path.Combine(data,"removal-plan.json");NoLinks(root,planFile);
  var plan=serializer.Deserialize<Dictionary<string,object>>(File.ReadAllText(planFile));if(Convert.ToInt32(plan["format"])!=1||(string)plan["installationId"]!=id)throw new InvalidOperationException();
  foreach(Dictionary<string,object> parent in (System.Collections.IEnumerable)plan["parents"]){int pid=Convert.ToInt32(parent["pid"]);try{using(var p=Process.GetProcessById(pid)){if(p.StartTime.ToUniversalTime().ToString("o")==(string)parent["creation"]&&!p.WaitForExit(30000)){Print(new{ok=false,retained=true,code="parent_still_running"});return 2;}}}catch(ArgumentException){}}
  var intent=serializer.Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(data,"lifecycle.json")));if((string)intent["desired"]!="stopped")throw new InvalidOperationException("Installation restarted during removal.");int native,bridge;if(NativeInUse(root,out native,out bridge)){File.WriteAllText(Path.Combine(data,"uninstalled.json"),serializer.Serialize(new{format=1,retainData=true,cleanupStatus="in_use_files_retained"}));Print(new{ok=false,retained=true,code="owned_process_still_running_or_unverified"});return 2;}
  bool changed=false;var directories=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
  var blocked=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
  foreach(Dictionary<string,object> file in ((System.Collections.IEnumerable)plan["files"]).Cast<Dictionary<string,object>>().OrderBy(item=>((string)item["name"]).EndsWith("/bin/node.exe",StringComparison.Ordinal)?0:1)){string name=(string)file["name"];string version=name.StartsWith("versions/",StringComparison.Ordinal)?name.Split('/')[1]:null;if(version!=null&&blocked.Contains(version)){changed=true;continue;}if(!(name=="Bridge.exe"||name=="installation.json"||name.StartsWith("versions/",StringComparison.Ordinal))||name.Contains(":")||name.Contains("\\")||name.Split('/').Any(part=>part==".."||part=="."))throw new InvalidOperationException();string target=Path.GetFullPath(Path.Combine(root,name.Replace('/',Path.DirectorySeparatorChar)));if(!Within(root,target))throw new InvalidOperationException();if(!File.Exists(target))continue;NoLinks(root,target);if(FileDigest(target)!=(string)file["sha256"]){changed=true;if(version!=null&&name.EndsWith("/bin/node.exe",StringComparison.Ordinal))blocked.Add(version);continue;}try{File.Delete(target);}catch{changed=true;if(version!=null&&name.EndsWith("/bin/node.exe",StringComparison.Ordinal))blocked.Add(version);continue;}for(string directory=Path.GetDirectoryName(target);Within(root,directory);directory=Path.GetDirectoryName(directory))directories.Add(directory);}
  foreach(string directory in directories.OrderByDescending(value=>value.Length))try{Directory.Delete(directory,false);}catch{}
  if(!changed&&Convert.ToBoolean(plan["deleteData"])&&Directory.Exists(data)){DataNoLinks(data);Directory.Delete(data,true);}else if(Directory.Exists(data))File.WriteAllText(Path.Combine(data,"uninstalled.json"),serializer.Serialize(new{format=1,retainData=true,cleanupStatus=changed?"changed_files_retained":"complete"}));
  try{Directory.Delete(Path.Combine(root,"versions"),false);}catch{}try{Directory.Delete(root,false);}catch{}Print(new{ok=true,changedFilesRetained=changed,retainData=!Convert.ToBoolean(plan["deleteData"])||changed});return 0;
 }
 static int Main(string[] a){try{
  // This .NET Framework 4.8 helper opts in before any managed path access.
  // Keep the change local to this process; ownership, hashes and reparse-point
  // checks still apply to every removal entry, including paths beyond MAX_PATH.
  AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
  AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
  if(a.Length==2&&a[0]=="process-state"){int pid;if(!Int32.TryParse(a[1],out pid)||pid<1)throw new ArgumentException();try{using(var p=Process.GetProcessById(pid))Print(new{alive=true,creation=p.StartTime.ToUniversalTime().ToString("o")});}catch(ArgumentException){Print(new{alive=false});}return 0;}
  if(a.Length==2&&a[0]=="process-info"){int pid;if(!Int32.TryParse(a[1],out pid)||pid<1)throw new ArgumentException();using(var p=Process.GetProcessById(pid))Print(new{creation=p.StartTime.ToUniversalTime().ToString("o")});return 0;}
  if(a.Length==7&&a[0]=="inspect"){
   int pid;if(!Int32.TryParse(a[1],out pid)||pid<1)throw new ArgumentException();ProcessIdentity state;try{state=Identity(pid);}catch(ArgumentException){state=new ProcessIdentity(){alive=false};}
   bool matched=state.alive&&SameFile(state.executable,a[2])&&(a[5]=="-"||state.creation==a[5]);bool recordEnded=!state.alive||(a[5]!="-"&&state.creation!=a[5]);Print(new{alive=state.alive,owned=matched,creation=state.creation,recordEnded=recordEnded,commandVerified=false,authenticatedRoleRequired=true});return 0;
  }
  if(a.Length==4&&a[0]=="configure-vsix"){
   using(var input=ZipFile.OpenRead(a[1]))using(var stream=new FileStream(a[2],FileMode.CreateNew,FileAccess.Write))using(var output=new ZipArchive(stream,ZipArchiveMode.Create)){
    var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);bool configured=false;
    foreach(var entry in input.Entries){if(!seen.Add(entry.FullName)||entry.FullName.StartsWith("/")||entry.FullName.Split('/').Contains("..")||entry.Length>8*1024*1024)throw new InvalidOperationException();var target=output.CreateEntry(entry.FullName,CompressionLevel.Optimal);using(var dest=target.Open()){
     if(entry.FullName=="extension/bridge.json"){using(var reader=new StreamReader(entry.Open())){var value=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(reader.ReadToEnd());if(!value.ContainsKey("install")||value["install"]!=null)throw new InvalidOperationException();}var bytes=Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(new{install=Path.GetFullPath(a[3]),layout=1}));dest.Write(bytes,0,bytes.Length);configured=true;}
     else using(var source=entry.Open())source.CopyTo(dest);
    }}if(!configured)throw new InvalidOperationException();
   }Print(new{ok=true});return 0;
  }
  if(a.Length==2&&a[0]=="power"){
   if(!new[]{"never","ac","always"}.Contains(a[1]))throw new ArgumentException();Task<string> input=Console.In.ReadLineAsync();
   try{while(!input.IsCompleted){bool hold=a[1]=="always"||a[1]=="ac"&&SystemInformation.PowerStatus.PowerLineStatus==PowerLineStatus.Online;if(SetThreadExecutionState(hold?0x80000001u:0x80000000u)==0)throw new InvalidOperationException();input.Wait(1000);}}finally{SetThreadExecutionState(0x80000000u);}return 0;
  }
  if(a.Length<3)throw new ArgumentException();string action=a[0],root=Path.GetFullPath(a[1]);Guid id;if(!Guid.TryParse(a[2],out id)||!Path.IsPathRooted(a[1]))throw new ArgumentException();
  if(action=="in-use"){int native,bridge;bool used=NativeInUse(root,out native,out bridge);Print(new{inUse=used,retentionSignals=native});return 0;}
  if(action=="cleanup")return Cleanup(root,id.ToString());
  if(action=="protect"){
   string directory=Path.Combine(root,"data");if((File.GetAttributes(directory)&FileAttributes.ReparsePoint)!=0)throw new InvalidOperationException();
   var acl=new DirectorySecurity();acl.SetAccessRuleProtection(true,false);var flags=InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit;
   acl.AddAccessRule(new FileSystemAccessRule(WindowsIdentity.GetCurrent().User,FileSystemRights.FullControl,flags,PropagationFlags.None,AccessControlType.Allow));
   acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null),FileSystemRights.FullControl,flags,PropagationFlags.None,AccessControlType.Allow));Directory.SetAccessControl(directory,acl);Print(new{ok=true});return 0;
  }
  if(action=="startup-read"||action=="startup-write"||action=="startup-remove"){
   string name="CodexBridge."+id.ToString(),keyPath=@"Software\Microsoft\Windows\CurrentVersion\Run";
   using(RegistryKey key=action=="startup-write"?Registry.CurrentUser.CreateSubKey(keyPath):Registry.CurrentUser.OpenSubKey(keyPath,action=="startup-remove")){
    string current=key==null?null:key.GetValue(name) as string;
    if(action=="startup-read"){Print(new{value=current});return 0;}if(a.Length!=4)throw new ArgumentException();
    if(action=="startup-write"){if(current!=null&&current!=a[3])throw new InvalidOperationException("Startup ownership changed.");key.SetValue(name,a[3],RegistryValueKind.String);}
    else if(current==a[3])key.DeleteValue(name,false);
   }Print(new{ok=true});return 0;
  }
  if(action=="shortcut"||action=="shortcut-remove"){
   string programs=Environment.GetFolderPath(Environment.SpecialFolder.Programs),suffix=" "+id.ToString().Substring(0,8)+".lnk",target=Path.Combine(root,"Bridge.exe");
   string folder=Path.Combine(programs,"Codex Phone Control"),file=Path.Combine(folder,"Codex Phone Control"+suffix),legacy=Path.Combine(programs,"Codex Bridge","Codex Bridge"+suffix);
   dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
   if(action=="shortcut"){
    Directory.CreateDirectory(folder);dynamic link=shell.CreateShortcut(file);
    if(File.Exists(file)&&!Same((string)link.TargetPath,target))throw new InvalidOperationException("Shortcut ownership changed.");
    link.TargetPath=target;link.WorkingDirectory=root;link.Description="Codex Phone Control settings, health and phone pairing";link.Save();
   }
   bool retained=false;
   // The old display name remains an upgrade/uninstall alias. Only remove a
   // link after verifying its target is this exact installation's executable.
   foreach(string candidate in action=="shortcut-remove"?new[]{file,legacy}:new[]{legacy}){
    if(!File.Exists(candidate))continue;dynamic link=shell.CreateShortcut(candidate);
    if(!Same((string)link.TargetPath,target)){retained=true;continue;}File.Delete(candidate);
   }
   Print(new{ok=true,retained=retained});return 0;
  }
  throw new ArgumentException();
 }catch(Exception error){Console.Error.WriteLine("The Windows operation could not be verified or completed. No unrelated resource was selected. ["+error.GetType().Name+"]");return 1;}}
}

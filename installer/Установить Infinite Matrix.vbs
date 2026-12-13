' ============================================================
'  Двойной клик по этому файлу = установка готового проекта.
'  Он сам скачает проект с GitHub и запустит Unreal Editor.
'  PowerShell при этом запускается скрыто, без мигающих окон.
' ============================================================
Option Explicit
Dim fso, shell, here, ps1, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
ps1 = here & "\install.ps1"

If Not fso.FileExists(ps1) Then
    MsgBox "Рядом с этим файлом должен лежать install.ps1" & vbCrLf & _
           "Скачай папку installer целиком.", vbCritical, "Infinite Matrix"
    WScript.Quit 1
End If

cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & ps1 & """"
shell.Run cmd, 1, False

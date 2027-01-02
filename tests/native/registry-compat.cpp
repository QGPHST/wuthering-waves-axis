// Standalone MSVC regression. Link secure_store.cpp and the installer libraries.
// Only synthetic descriptors are used by default. --read-parents opens no product keys.
#include "../../native/trusted-launch/install_registration.cpp"
#include <cstdio>

int main(int argc, char** argv) try {
    using namespace wwaxis::install;
    const S sw=L"HKLM\\SOFTWARE";
    const S uninstall=sw+L"\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
    const S creator=L"O:BAD:P(A;CI;KA;;;CO)(A;;KA;;;BA)(A;;KR;;;BU)";
    const S terminal=L"O:SYD:P(A;CIIO;SDGWGR;;;S-1-5-13)(A;;0x3001f;;;S-1-5-13)(A;;KA;;;SY)";
    int checked=0;
    auto check=[&](const S& path,const S& descriptor,bool expected){
        Local sd;
        if(!ConvertStringSecurityDescriptorToSecurityDescriptorW(
            descriptor.c_str(),SDDL_REVISION_1,&sd.p,nullptr))fail("Invalid fixture");
        PSID owner=nullptr;PACL acl=nullptr;BOOL present=FALSE,def=FALSE;
        if(!GetSecurityDescriptorOwner(sd.p,&owner,&def) ||
           !GetSecurityDescriptorDacl(sd.p,&present,&acl,&def) || !present)fail("Missing fixture ACL");
        bool ok=true;
        try {verifySecurity(path,owner,acl);}catch(const std::runtime_error&){ok=false;}
        if(ok!=expected)throw std::runtime_error("Unexpected ACL result: "+std::to_string(checked+1));
        ++checked;
    };
    check(sw,creator,true);
    check(uninstall,terminal,true);
    for(const auto& leaf:{sw+L"\\"+guid,uninstall+L"\\"+guid}){
        check(leaf,L"O:BAG:BAD:P(A;;KA;;;SY)(A;;KA;;;BA)(A;;KR;;;BU)",true);
        check(leaf,creator,false);
        check(leaf,terminal,false);
        check(leaf,L"O:BAD:P(A;;KW;;;BU)",false);
    }
    check(sw,terminal,false);
    check(uninstall,creator,false);
    check(uninstall,L"O:SYD:P(A;;KA;;;S-1-5-13)",false);
    check(uninstall,L"O:SYD:P(A;CI;0x3001f;;;S-1-5-13)",false);
    check(uninstall,terminal+L"(A;;KW;;;WD)",false);
    check(sw,L"O:BUD:P(A;CI;KA;;;CO)",false);
    check(sw,L"O:BAD:P(A;CI;KA;;;BU)",false);
    std::printf("ACL cases passed: %d\n",checked);
    if(argc==2 && std::strcmp(argv[1],"--read-parents")==0){
        Tx t;
        auto a=open(t,nullptr,L"SOFTWARE",false,false);
        auto b=open(t,&a,L"Microsoft",false,false);
        auto c=open(t,&b,L"Windows",false,false);
        auto d=open(t,&c,L"CurrentVersion",false,false);
        auto e=open(t,&d,L"Uninstall",false,false);
        if(e.path!=uninstall)fail("Wrong path");
        std::puts("Read-only registry traversal passed");
    }
    return 0;
}catch(const std::exception& e){std::fprintf(stderr,"%s\n",e.what());return 1;}

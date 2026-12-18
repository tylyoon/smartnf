package com.onrender.smartnf.web;

import java.util.List;
import org.springframework.web.bind.annotation.*;

@ControllerAdvice
public class SmartNavigationAdvice {
    private final SmartNavigation navigation;
    public SmartNavigationAdvice(SmartNavigation navigation) {this.navigation=navigation;}
    /** Resolve Spring Security's deferred token before a long HTML view commits its response. */
    @ModelAttribute public void prepareHtmlCsrf(jakarta.servlet.http.HttpServletRequest request) {
        if(request.getDispatcherType()!=jakarta.servlet.DispatcherType.REQUEST
                ||request.getRequestURI().startsWith(request.getContextPath()+"/api/"))return;
        Object value=request.getAttribute(org.springframework.security.web.csrf.CsrfToken.class.getName());
        if(value instanceof org.springframework.security.web.csrf.CsrfToken token)token.getToken();
    }
    @ModelAttribute("smartMyPageLinks") public List<SmartNavigation.Page> myPageLinks() {return navigation.myPage();}
    @ModelAttribute("smartPersonalFlow") public List<SmartNavigation.Page> personalFlow() {return navigation.personalFlow();}
    @ModelAttribute("smartIsSiteAdmin") public boolean isSiteAdmin(org.springframework.security.core.Authentication auth) {return navigation.isAdmin(auth);}
}

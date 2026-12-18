package com.onrender.smartnf.health;
import org.springframework.stereotype.Controller;import org.springframework.security.core.Authentication;import org.springframework.web.bind.annotation.GetMapping;
@Controller public class ShoppingListPageController {
 private final CurrentHealthMember current;public ShoppingListPageController(CurrentHealthMember current){this.current=current;}
 @GetMapping("/mypage/shopping")
 public String page(Authentication auth, org.springframework.ui.Model model,
                    jakarta.servlet.http.HttpServletResponse response,
                    @org.springframework.web.bind.annotation.RequestParam(defaultValue="0") String embed,
                    @org.springframework.web.bind.annotation.RequestParam(required=false)
                    @org.springframework.format.annotation.DateTimeFormat(iso=org.springframework.format.annotation.DateTimeFormat.ISO.DATE)
                    java.time.LocalDate date,
                    @org.springframework.web.bind.annotation.RequestParam(defaultValue="cart") String tab) {
  current.id(auth);
  if (!"1".equals(embed) || date == null) return "health/shopping-lists";
  response.setHeader("Cache-Control", "no-store");
  model.addAttribute("shoppingCalendarDate", date);
  if (!"history".equals(tab)) return "health/shopping-lists";
  model.addAttribute("purchaseView", "lists");
  model.addAttribute("purchaseHistory", true);
  model.addAttribute("purchaseMyPage", true);
  return "preview/shopping-selected";
 }
 @GetMapping("/mypage/shopping/{screen:cart|history}")
 public String purchaseHistory(Authentication authentication,
                               @org.springframework.web.bind.annotation.PathVariable String screen,
                               org.springframework.ui.Model model,
                               jakarta.servlet.http.HttpServletResponse response) {
  current.id(authentication);
  model.addAttribute("purchaseView", "lists");
  model.addAttribute("purchaseHistory", "history".equals(screen));
  model.addAttribute("purchaseMyPage", true);
  response.setHeader("Cache-Control", "no-store");
  return "preview/shopping-selected";
 }
 @GetMapping("/preview/shopping/groceries")
 public String groceries(Authentication authentication, org.springframework.ui.Model model,
                         jakarta.servlet.http.HttpServletResponse response) {
  current.id(authentication);
  model.addAttribute("smartnfShoppingHome", true);
  response.setHeader("Cache-Control", "no-store");
  return "preview/shopping-groceries";
 }
 @GetMapping("/preview/shopping/lists") public String shopping(Authentication a,org.springframework.ui.Model model,jakarta.servlet.http.HttpServletResponse response,
  @org.springframework.web.bind.annotation.RequestParam(defaultValue="history") String tab){
  current.id(a);model.addAttribute("smartnfShoppingHome",true);model.addAttribute("purchaseView","lists");model.addAttribute("purchaseHistory","history".equals(tab));
  response.setHeader("Cache-Control","no-store");return "preview/shopping-selected";
 }
}
